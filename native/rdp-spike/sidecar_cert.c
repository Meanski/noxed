/*
 * Server certificates. FreeRDP runs with ExternalCertificateManagement, so it
 * calls this for every certificate it hasn't accepted in this process, right
 * after the TLS handshake and before anything else is sent: NLA (CredSSP) and
 * the client info PDU, the two places credentials travel, both come later. Its
 * own known_hosts file and trust stores are not consulted; the app remembers
 * what was trusted and asks the user about the rest.
 *
 * The question goes out as an NXT1 message; the answer is a "ca" line on stdin.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <winpr/sysinfo.h>

#include "sidecar.h"

/* The app has its own, shorter limit on the question; this one only covers an
 * app that never answers. */
#define CERT_ANSWER_TIMEOUT_MS (10u * 60u * 1000u)
#define CERT_HEADER_BYTES 20
#define CERT_MAX_BYTES (256u * 1024u)

static BOOL ask(SidecarContext* ctx, const BYTE* pem, size_t length, const char* host, UINT16 port)
{
	const size_t hostLen = strlen(host);
	const UINT32 question = ++ctx->certQuestions;
	BYTE* body = malloc(hostLen + length);
	if (!body)
		return FALSE;
	memcpy(body, host, hostLen);
	memcpy(body + hostLen, pem, length);

	BYTE header[CERT_HEADER_BYTES];
	memcpy(header, "NXT1", 4);
	sidecar_write_u32_le(header + 4, question);
	sidecar_write_u32_le(header + 8, port);
	sidecar_write_u32_le(header + 12, (UINT32)hostLen);
	sidecar_write_u32_le(header + 16, (UINT32)length);
	const BOOL sent =
	    sidecar_writer_send(&ctx->writer, header, sizeof(header), body, hostLen + length);
	free(body);
	if (!sent)
		return FALSE;

	SidecarShared* s = &ctx->shared;
	const UINT64 deadline = GetTickCount64() + CERT_ANSWER_TIMEOUT_MS;
	for (;;)
	{
		ResetEvent(s->wake);
		EnterCriticalSection(&s->lock);
		const BOOL answered = s->certAnswered == question;
		const BOOL accepted = s->certAccepted;
		const BOOL eof = s->eof;
		LeaveCriticalSection(&s->lock);
		if (eof)
			return FALSE;
		if (answered)
			return accepted;
		const UINT64 now = GetTickCount64();
		if (now >= deadline || sidecar_writer_failed(&ctx->writer))
			return FALSE;
		WaitForSingleObject(s->wake, (DWORD)(deadline - now));
	}
}

int sidecar_verify_certificate(freerdp* instance, const BYTE* pem, size_t length, const char* host,
                               UINT16 port, DWORD flags)
{
	(void)flags;
	SidecarContext* ctx = (SidecarContext*)instance->context;
	if (pem && host && length > 0 && length <= CERT_MAX_BYTES && ask(ctx, pem, length, host, port))
		return 1;
	ctx->certRefused = TRUE;
	/* Negative or zero both refuse; zero does it without FreeRDP logging the
	 * whole certificate as an error. */
	return 0;
}
