#include "sidecar_writer.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <winpr/sysinfo.h>
#include <winpr/thread.h>

#ifdef _WIN32
#include <io.h>
#else
#include <errno.h>
#include <unistd.h>
#endif

struct s_writer_message
{
	WriterMessage* next;
	size_t len;
	BYTE* data;
};

/* write() with a count over INT_MAX fails on macOS and doesn't fit Windows'
 * unsigned int, so large frames go in pieces. */
#define WRITE_CHUNK (4u * 1024u * 1024u)

/* Raw writes instead of stdio: a thread blocked inside fwrite would hold the
 * stream lock, and exit() would then wait for it forever. */
static BOOL write_all(const BYTE* data, size_t len)
{
	while (len > 0)
	{
		const size_t chunk = len < WRITE_CHUNK ? len : WRITE_CHUNK;
#ifdef _WIN32
		const int n = _write(_fileno(stdout), data, (unsigned int)chunk);
		if (n <= 0)
			return FALSE;
#else
		const ssize_t n = write(STDOUT_FILENO, data, chunk);
		if (n < 0 && errno == EINTR)
			continue;
		if (n <= 0)
			return FALSE;
#endif
		data += n;
		len -= (size_t)n;
	}
	return TRUE;
}

static void fail(SidecarWriter* writer)
{
	EnterCriticalSection(&writer->lock);
	writer->failed = TRUE;
	LeaveCriticalSection(&writer->lock);
	SetEvent(writer->progress);
}

static DWORD WINAPI writer_thread(LPVOID arg)
{
	SidecarWriter* writer = (SidecarWriter*)arg;
	for (;;)
	{
		ResetEvent(writer->work);
		EnterCriticalSection(&writer->lock);
		WriterMessage* message = writer->first;
		if (message)
		{
			writer->first = message->next;
			if (!writer->first)
				writer->last = NULL;
		}
		const BOOL frame = !message && writer->frameReady;
		LeaveCriticalSection(&writer->lock);

		if (message)
		{
			const BOOL ok = write_all(message->data, message->len);
			free(message);
			if (!ok)
				break;
			EnterCriticalSection(&writer->lock);
			writer->queued--;
			LeaveCriticalSection(&writer->lock);
			SetEvent(writer->progress);
		}
		else if (frame)
		{
			if (!write_all(writer->frame, writer->frameLen))
				break;
			EnterCriticalSection(&writer->lock);
			writer->frameReady = FALSE;
			LeaveCriticalSection(&writer->lock);
			SetEvent(writer->progress);
		}
		else
		{
			WaitForSingleObject(writer->work, INFINITE);
		}
	}
	fail(writer);
	return 0;
}

BOOL sidecar_writer_start(SidecarWriter* writer, HANDLE progress)
{
	InitializeCriticalSection(&writer->lock);
	writer->progress = progress;
	writer->work = CreateEvent(NULL, TRUE, FALSE, NULL);
	if (!writer->work)
		return FALSE;
	/* Never joined: it may be blocked on a full pipe when the process ends. */
	HANDLE thread = CreateThread(NULL, 0, writer_thread, writer, 0, NULL);
	if (!thread)
		return FALSE;
	CloseHandle(thread);
	return TRUE;
}

BOOL sidecar_writer_send(SidecarWriter* writer, const BYTE* header, size_t headerLen,
                         const BYTE* body, size_t bodyLen)
{
	WriterMessage* message = malloc(sizeof(*message) + headerLen + bodyLen);
	if (!message)
		return FALSE;
	message->next = NULL;
	message->len = headerLen + bodyLen;
	message->data = (BYTE*)(message + 1);
	memcpy(message->data, header, headerLen);
	if (bodyLen)
		memcpy(message->data + headerLen, body, bodyLen);

	EnterCriticalSection(&writer->lock);
	if (writer->last)
		writer->last->next = message;
	else
		writer->first = message;
	writer->last = message;
	writer->queued++;
	LeaveCriticalSection(&writer->lock);
	SetEvent(writer->work);
	return TRUE;
}

BOOL sidecar_writer_failed(SidecarWriter* writer)
{
	EnterCriticalSection(&writer->lock);
	const BOOL failed = writer->failed;
	LeaveCriticalSection(&writer->lock);
	return failed;
}

BOOL sidecar_writer_idle(SidecarWriter* writer)
{
	EnterCriticalSection(&writer->lock);
	const BOOL idle = writer->queued == 0;
	LeaveCriticalSection(&writer->lock);
	return idle;
}

BOOL sidecar_writer_frame_free(SidecarWriter* writer)
{
	EnterCriticalSection(&writer->lock);
	const BOOL isFree = !writer->frameReady && !writer->failed;
	LeaveCriticalSection(&writer->lock);
	return isFree;
}

BYTE* sidecar_writer_frame_buffer(SidecarWriter* writer, size_t len)
{
	if (!sidecar_writer_frame_free(writer))
		return NULL;
	if (writer->frameCap < len)
	{
		BYTE* grown = malloc(len);
		if (!grown)
			return NULL;
		free(writer->frame);
		writer->frame = grown;
		writer->frameCap = len;
	}
	return writer->frame;
}

void sidecar_writer_send_frame(SidecarWriter* writer, size_t len)
{
	writer->frameLen = len;
	EnterCriticalSection(&writer->lock);
	writer->frameReady = TRUE;
	LeaveCriticalSection(&writer->lock);
	SetEvent(writer->work);
}

void sidecar_writer_drain(SidecarWriter* writer, DWORD timeoutMs)
{
	const UINT64 deadline = GetTickCount64() + timeoutMs;
	while (GetTickCount64() < deadline)
	{
		ResetEvent(writer->progress);
		if (sidecar_writer_failed(writer) ||
		    (sidecar_writer_idle(writer) && sidecar_writer_frame_free(writer)))
			return;
		WaitForSingleObject(writer->progress, 20);
	}
}
