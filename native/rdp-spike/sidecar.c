/*
 * noxed RDP sidecar.
 *
 * A long-lived child process: it connects to an RDP host, streams the desktop
 * to stdout and takes input on stdin. The Electron main process
 * (src/main/ipc/rdp.ts) spawns it and passes frames on to a <canvas> in the
 * renderer. (spike.c next to it is the original one-frame-to-disk proof of the
 * pixel path.)
 *
 * stdout is binary and little-endian: messages that each start with a 4-byte
 * magic, followed by u32 fields. New kinds of data get a new magic.
 *
 *   NXF3  one frame: everything that changed since the previous one
 *           seq, desktopW, desktopH, rectCount (1..64), dataLen
 *           then rectCount times x, y, w, h
 *           then dataLen bytes: each rectangle's pixels in turn, tightly
 *           packed RGBA
 *         Paint every rectangle, then answer "ak <seq>". No more than two
 *         frames are ever unanswered; changes meanwhile merge into the next
 *         one, so a slow reader sees fewer frames, never old ones.
 *   NXP1  mouse pointer
 *           kind (0 default, 1 hidden, 2 new shape, 3 shape seen before),
 *           id, w, h, hotX, hotY, dataLen, then dataLen bytes of RGBA (kind 2)
 *         A new shape replaces whatever had its id; id 0 is never reused.
 *   NXC1  clipboard text copied in the session
 *           len (1..1 MiB), then len bytes of UTF-8
 *   NXD1  whether the server has Display Control (1) or not (0), sent once
 *   NXT1  the server's certificate; nothing goes to the server until it is
 *         answered with "ca <question> <0|1>"
 *           question, port, hostLen, pemLen, then the host, then the PEM chain
 *
 * stdin: the password as the first line, then one command per line.
 * Coordinates are desktop pixels:
 *   mv <x> <y>              pointer move
 *   md <x> <y> <btn>        button down (0 left, 1 right, 2 middle, 3 back, 4 forward)
 *   mu <x> <y> <btn>        button up
 *   mw <x> <y> <delta>      wheel (signed RDP rotation, ~120 per notch)
 *   kd <scancode> <ext>     key down (RDP set-1 scancode; ext: 0/1)
 *   ku <scancode> <ext>     key up
 *   uc <down> <unit>        unicode key (down: 1=press 0=release)
 *   ks <flags>              lock keys that are on: 1 scroll + 2 num + 4 caps
 *   rs <w> <h> <scale>      resize the desktop (200..8192) and set its scale in
 *                           percent (100..500). Needs the server's Display
 *                           Control channel; waits for it otherwise.
 *   ct <len>                clipboard text: exactly <len> raw UTF-8 bytes (no
 *                           terminator, may contain newlines) follow the line
 *   ak <seq>                painted every frame up to seq
 *   ca <question> <0|1>     answer to a certificate question
 *
 * Diagnostics go to stderr ONLY. rdp.ts shows the last "[sidecar] error: ..."
 * line in the tab.
 *
 * Usage: rdp-sidecar <host> <port> <user> [width] [height] [scale]
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <winsock2.h>
#include <io.h>
#include <fcntl.h>
#else
#include <signal.h>
#include <unistd.h>
#endif

#include <freerdp/error.h>
#include <freerdp/gdi/gdi.h>
#include <winpr/synch.h>
#include <winpr/thread.h>
#include <winpr/sysinfo.h>
#include <winpr/wlog.h>

#include "sidecar.h"

/* How long after the connect a server gets to offer Display Control before the
 * app is told it has none. It normally arrives within a second. */
#define DISP_REPORT_MS 5000
/* How long the last messages of a finished session may take to go out. */
#define DRAIN_MS 1000

void sidecar_write_u32_le(BYTE* p, UINT32 v)
{
	p[0] = (BYTE)(v & 0xFF);
	p[1] = (BYTE)((v >> 8) & 0xFF);
	p[2] = (BYTE)((v >> 16) & 0xFF);
	p[3] = (BYTE)((v >> 24) & 0xFF);
}

/* Keep stdout a pure binary frame channel. FreeRDP's WLog console appender
 * sends WARN/ERROR to stderr but INFO/DEBUG to *stdout*, which corrupts our
 * framed stream. Pin the appender to stderr so logging can never touch stdout,
 * and raise the threshold to ERROR so benign WARN noise (NEON TODO, the
 * experimental-build banner, the cert-ignore notice we trigger deliberately,
 * thread-priority notes) stays out of the console — genuine failures still log
 * at ERROR. The parser side (rdp.ts) also resyncs defensively. Must run before
 * any FreeRDP context is created. */
static void quiet_wlog_to_stderr(void)
{
	wLog* root = WLog_GetRoot();
	if (!root)
		return;
	WLog_SetLogAppenderType(root, WLOG_APPENDER_CONSOLE);
	wLogAppender* appender = WLog_GetLogAppender(root);
	if (appender)
		WLog_ConfigureAppender(appender, "outputstream", (void*)"stderr");
	WLog_SetLogLevel(root, WLOG_ERROR);
}

/* Map the common connect failures to messages a person can act on. rdp.ts
 * surfaces the last "[sidecar] error: ..." stderr line in the RDP tab, so this
 * is what the user sees when a connect fails. */
static const char* connect_error_message(UINT32 code)
{
	switch (code)
	{
		case FREERDP_ERROR_CONNECT_LOGON_FAILURE:
		case FREERDP_ERROR_AUTHENTICATION_FAILED:
			return "Sign-in failed: the username or password is incorrect.";
		case FREERDP_ERROR_CONNECT_ACCOUNT_LOCKED_OUT:
			return "Sign-in failed: the account is locked out.";
		case FREERDP_ERROR_CONNECT_ACCOUNT_DISABLED:
			return "Sign-in failed: the account is disabled.";
		case FREERDP_ERROR_CONNECT_ACCOUNT_EXPIRED:
			return "Sign-in failed: the account has expired.";
		case FREERDP_ERROR_CONNECT_ACCOUNT_RESTRICTION:
			return "Sign-in failed: an account restriction blocked the logon.";
		case FREERDP_ERROR_CONNECT_PASSWORD_EXPIRED:
		case FREERDP_ERROR_CONNECT_PASSWORD_CERTAINLY_EXPIRED:
			return "Sign-in failed: the password has expired and must be changed.";
		case FREERDP_ERROR_CONNECT_PASSWORD_MUST_CHANGE:
			return "Sign-in failed: the password must be changed before signing in.";
		case FREERDP_ERROR_CONNECT_FAILED:
		case FREERDP_ERROR_CONNECT_TRANSPORT_FAILED:
			return "Could not reach the host. Check the address, port, and that Remote Desktop is enabled.";
		case FREERDP_ERROR_DNS_NAME_NOT_FOUND:
		case FREERDP_ERROR_DNS_ERROR:
			return "Could not resolve the hostname. Check the address.";
		case FREERDP_ERROR_TLS_CONNECT_FAILED:
			return "TLS negotiation with the host failed.";
		case FREERDP_ERROR_SECURITY_NEGO_CONNECT_FAILED:
			return "Security negotiation failed. The host may only offer the old RDP encryption, "
			       "which can't prove which server it is.";
		case FREERDP_ERROR_CONNECT_CANCELLED:
			return "The connection was cancelled.";
		default:
			return NULL;
	}
}

static BOOL sidecar_pre_connect(freerdp* instance)
{
	return sidecar_channels_subscribe(instance->context);
}

static BOOL sidecar_post_connect(freerdp* instance)
{
	if (!gdi_init(instance, PIXEL_FORMAT_BGRA32))
		return FALSE;
	instance->context->update->EndPaint = sidecar_end_paint;
	instance->context->update->DesktopResize = sidecar_desktop_resize;
	sidecar_pointer_register(instance->context);
	fprintf(stderr, "[sidecar] connected, streaming frames\n");
	return TRUE;
}

static BOOL sidecar_client_new(freerdp* instance, rdpContext* context)
{
	instance->PreConnect = sidecar_pre_connect;
	instance->PostConnect = sidecar_post_connect;
	/* See sidecar_cert.c; ExternalCertificateManagement selects it. */
	instance->VerifyX509Certificate = sidecar_verify_certificate;
	/* Up before the connect: channel callbacks can fire during it. */
	return sidecar_shared_init(&((SidecarContext*)context)->shared);
}

static void sidecar_client_free(freerdp* instance, rdpContext* context)
{
	(void)instance;
	SidecarContext* ctx = (SidecarContext*)context;
	if (!ctx)
		return;
	sidecar_shared_free(&ctx->shared);
}

static int sidecar_client_start(rdpContext* context)
{
	(void)context;
	return 0;
}

static int sidecar_client_stop(rdpContext* context)
{
	(void)context;
	return 0;
}

static int sidecar_entry(RDP_CLIENT_ENTRY_POINTS* pEntryPoints)
{
	pEntryPoints->Version = RDP_CLIENT_INTERFACE_VERSION;
	pEntryPoints->Size = sizeof(RDP_CLIENT_ENTRY_POINTS);
	pEntryPoints->ContextSize = sizeof(SidecarContext);
	pEntryPoints->ClientNew = sidecar_client_new;
	pEntryPoints->ClientFree = sidecar_client_free;
	pEntryPoints->ClientStart = sidecar_client_start;
	pEntryPoints->ClientStop = sidecar_client_stop;
	return 0;
}

/* Ends the process without exit()'s cleanup: that would wait for the stdin
 * reader or the writer thread, either of which may be blocked on its pipe while
 * holding a stdio lock. Everything that needs flushing has been by now. */
static void end_process(int code)
{
	fflush(stderr);
	_exit(code);
}

/* Runs until the session or the app goes away. */
static int run_session(SidecarContext* ctx)
{
	rdpContext* context = &ctx->common.context;
	SidecarShared* shared = &ctx->shared;
	while (!freerdp_shall_disconnect_context(context))
	{
		ResetEvent(shared->wake);
		/* Input first: it must not wait behind screen updates. */
		sidecar_drain_input(ctx);
		sidecar_clipboard_flush_remote(ctx);
		sidecar_pointer_pump(ctx);
		sidecar_frame_pump(ctx);
		const DWORD timeout = sidecar_display_pump(ctx);

		EnterCriticalSection(&shared->lock);
		const BOOL eof = shared->eof;
		LeaveCriticalSection(&shared->lock);
		if (eof || sidecar_writer_failed(&ctx->writer))
			return 0; /* the app is gone */

		/* Leave one slot for the wake handle. */
		HANDLE handles[64];
		DWORD count = freerdp_get_event_handles(context, handles, 63);
		if (count == 0)
		{
			fprintf(stderr, "[sidecar] failed to get event handles\n");
			return 1;
		}
		handles[count] = shared->wake;
		if (WaitForMultipleObjects(count + 1, handles, FALSE, timeout) == WAIT_FAILED)
		{
			fprintf(stderr, "[sidecar] wait failed\n");
			return 1;
		}
		/* Handles one server message at most, so input gets its turn again
		 * even while the screen changes constantly. */
		if (!freerdp_check_event_handles(context))
			return 0;
	}
	return 0;
}

int main(int argc, char* argv[])
{
	if (argc < 4 || argc > 7)
	{
		fprintf(stderr, "usage: %s <host> <port> <user> [width] [height] [scale]\n", argv[0]);
		fprintf(stderr, "password will be read from stdin\n");
		return 2;
	}

#ifdef _WIN32
	/* stdio defaults to text mode on Windows: stdout would translate \n ->
	 * \r\n inside the binary frame stream, and stdin would drop the \r of
	 * clipboard text (and stop at 0x1A), breaking the "ct" byte count. */
	_setmode(_fileno(stdout), _O_BINARY);
	_setmode(_fileno(stdin), _O_BINARY);
#else
	/* A closed stdout should end the session, not kill the process. */
	signal(SIGPIPE, SIG_IGN);
#endif

	const char* host = argv[1];
	const UINT32 port = (UINT32)strtoul(argv[2], NULL, 10);
	const char* user = argv[3];
	const UINT32 width = (argc >= 5) ? (UINT32)strtoul(argv[4], NULL, 10) : 1280;
	const UINT32 height = (argc >= 6) ? (UINT32)strtoul(argv[5], NULL, 10) : 800;
	UINT32 scale = (argc >= 7) ? (UINT32)strtoul(argv[6], NULL, 10) : 100;
	if (scale < 100 || scale > 500)
		scale = 100;

	/* "DOMAIN\user" must go into separate Domain/Username settings for NLA;
	 * xfreerdp does this split in its command-line layer, so we mirror it. UPN
	 * form ("user@domain") is understood natively and passes through as-is. */
	const char* domain = NULL;
	char userbuf[256] = { 0 };
	const char* backslash = strchr(user, '\\');
	if (backslash && backslash != user && (size_t)(backslash - user) < sizeof(userbuf))
	{
		memcpy(userbuf, user, (size_t)(backslash - user));
		userbuf[backslash - user] = '\0';
		domain = userbuf;
		user = backslash + 1;
	}

	/* Read password from stdin to avoid exposing it in process list */
	char pass[256];
	if (!fgets(pass, sizeof(pass), stdin)) {
		fprintf(stderr, "[sidecar] failed to read password from stdin\n");
		return 2;
	}
	pass[strcspn(pass, "\r\n")] = '\0';

	quiet_wlog_to_stderr();

	RDP_CLIENT_ENTRY_POINTS entry = { 0 };
	sidecar_entry(&entry);

#ifdef _WIN32
	/* FreeRDP's own Windows client initializes Winsock in its global init;
	 * without it getaddrinfo fails and freerdp_connect reports
	 * DNS_NAME_NOT_FOUND even for a valid host. */
	WSADATA wsaData;
	if (WSAStartup(MAKEWORD(2, 2), &wsaData) != 0)
	{
		fprintf(stderr, "[sidecar] WSAStartup failed\n");
		return 1;
	}
#endif

	rdpContext* context = freerdp_client_context_new(&entry);
	if (!context)
	{
		fprintf(stderr, "[sidecar] failed to create client context\n");
		return 1;
	}

	rdpSettings* settings = context->settings;
	freerdp_settings_set_string(settings, FreeRDP_ServerHostname, host);
	freerdp_settings_set_uint32(settings, FreeRDP_ServerPort, port);
	freerdp_settings_set_string(settings, FreeRDP_Username, user);
	if (domain)
		freerdp_settings_set_string(settings, FreeRDP_Domain, domain);
	freerdp_settings_set_string(settings, FreeRDP_Password, pass);
	/* Every certificate goes to sidecar_verify_certificate. Plain RDP security
	 * has no certificate to check at all, and a server (or someone in between)
	 * could pick it to get around the question, so it is not offered. */
	freerdp_settings_set_bool(settings, FreeRDP_IgnoreCertificate, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_ExternalCertificateManagement, TRUE);
	freerdp_settings_set_bool(settings, FreeRDP_RdpSecurity, FALSE);
	if (!sidecar_apply_geometry(settings, width, height, scale))
	{
		fprintf(stderr, "[sidecar] failed to set the desktop size\n");
		return 1;
	}
	freerdp_settings_set_uint32(settings, FreeRDP_ColorDepth, 32);

	/* This viewer is a plain GDI framebuffer, so every channel-backed feature
	 * is off except the two it uses: cliprdr (text clipboard) and Display
	 * Control (live resize, carried over drdynvc). The static FreeRDP we ship
	 * is trimmed (build-freerdp-static.sh), but it keeps cliprdr, drdynvc and
	 * disp. freerdp_client_load_addins only loads channels compiled into the
	 * library, so a build without them connects anyway, minus the feature. */
	freerdp_settings_set_bool(settings, FreeRDP_SupportGraphicsPipeline, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_NetworkAutoDetect, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_SupportHeartbeatPdu, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_SupportMultitransport, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_DeviceRedirection, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_RedirectClipboard, TRUE);
	freerdp_settings_set_bool(settings, FreeRDP_AudioPlayback, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_AudioCapture, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_SupportDisplayControl, TRUE);
	freerdp_settings_set_bool(settings, FreeRDP_SupportGeometryTracking, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_SupportVideoOptimized, FALSE);
	freerdp_settings_set_bool(settings, FreeRDP_MultiTouchInput, FALSE);

	freerdp* instance = context->instance;
	SidecarContext* ctx = (SidecarContext*)context;
	SidecarShared* shared = &ctx->shared;
	int rc = 0;

	/* Both threads are up before the connect, for the certificate question. */
	HANDLE reader = sidecar_writer_start(&ctx->writer, shared->wake)
	                    ? CreateThread(NULL, 0, sidecar_stdin_thread, shared, 0, NULL)
	                    : NULL;
	if (!reader)
	{
		fprintf(stderr, "[sidecar] error: could not start the I/O threads\n");
		return 1;
	}
	CloseHandle(reader);

	if (!freerdp_connect(instance))
	{
		const UINT32 err = freerdp_get_last_error(context);
		const char* friendly = ctx->certRefused
		                           ? "The server's certificate was not accepted, so nothing was sent."
		                           : connect_error_message(err);
		if (friendly)
			fprintf(stderr, "[sidecar] error: %s\n", friendly);
		else
			fprintf(stderr, "[sidecar] error: connect failed — %s (0x%08X)\n",
			        freerdp_get_last_error_string(err), err);
		rc = 1;
		goto cleanup;
	}

	EnterCriticalSection(&shared->lock);
	shared->acceptInput = TRUE;
	LeaveCriticalSection(&shared->lock);
	ctx->dispDeadline = GetTickCount64() + DISP_REPORT_MS;
	rc = run_session(ctx);

	/* If the server ended the session, surface why instead of a silent drop.
	 * A deliberate sign-out/disconnect is a normal end; everything else
	 * (kicked by another connection, idle timeout, license/protocol errors)
	 * exits nonzero so rdp.ts shows the reason in the tab. */
	{
		const UINT32 info = freerdp_error_info(instance);
		const BOOL normalEnd = info == ERRINFO_SUCCESS ||
		                       info == ERRINFO_RPC_INITIATED_DISCONNECT ||
		                       info == ERRINFO_RPC_INITIATED_LOGOFF ||
		                       info == ERRINFO_LOGOFF_BY_USER;
		if (!normalEnd)
		{
			fprintf(stderr, "[sidecar] error: session ended by server — %s\n",
			        freerdp_get_error_info_string(info));
			rc = 1;
		}
	}

	freerdp_disconnect(instance);

cleanup:
	/* The process ends here, so the context (which the threads still point
	 * into) is left to the OS. */
	sidecar_writer_drain(&ctx->writer, DRAIN_MS);
	end_process(rc);
	return rc;
}
