# Dev build. FreeRDP 3 + WinPR 3 via pkg-config (brew install freerdp).
# On Apple Silicon brew, the .pc files live under /opt/homebrew/lib/pkgconfig.

PKG_CONFIG_PATH := $(shell brew --prefix)/lib/pkgconfig:$(PKG_CONFIG_PATH)
export PKG_CONFIG_PATH

PKGS    := freerdp-client3 freerdp3 winpr3
CFLAGS  := -Wall -Wextra -O2 $(shell pkg-config --cflags $(PKGS))
LDFLAGS := $(shell pkg-config --libs $(PKGS))

all: rdp-spike rdp-sidecar

rdp-spike: spike.c
	$(CC) $(CFLAGS) -o $@ spike.c $(LDFLAGS)

# No FreeRDP in these, so `make test` runs anywhere with a C compiler.
PURE_SRC    := sidecar_input.c sidecar_pixels.c sidecar_region.c
PURE_HDR    := sidecar_input.h sidecar_pixels.h sidecar_region.h
SIDECAR_SRC := sidecar.c sidecar_cert.c sidecar_channels.c sidecar_frames.c sidecar_pointer.c \
               sidecar_stdin.c sidecar_writer.c $(PURE_SRC)
SIDECAR_HDR := sidecar.h sidecar_writer.h $(PURE_HDR)

rdp-sidecar: $(SIDECAR_SRC) $(SIDECAR_HDR)
	$(CC) $(CFLAGS) -o $@ $(SIDECAR_SRC) $(LDFLAGS)

# Production sidecar: statically linked against the minimal FreeRDP built by
# build-freerdp-static.sh, so it ships with no Homebrew/dylib dependencies.
# Outputs to `rdp-sidecar` (same path the app + extraResources expect). Run the
# build script first: ./build-freerdp-static.sh
ARCH        := $(shell uname -m)
STATIC      := .freerdp-static/$(ARCH)
OPENSSL     := $(shell brew --prefix openssl@3)
JANSSON     := $(shell brew --prefix jansson)
STATIC_LIBS := $(STATIC)/lib/libfreerdp-client3.a $(STATIC)/lib/libfreerdp3.a $(STATIC)/lib/libwinpr3.a \
               $(OPENSSL)/lib/libssl.a $(OPENSSL)/lib/libcrypto.a \
               $(JANSSON)/lib/libjansson.a

rdp-sidecar-static: $(SIDECAR_SRC) $(SIDECAR_HDR)
	$(CC) -Wall -Wextra -O2 \
	  -I$(STATIC)/include/freerdp3 -I$(STATIC)/include/winpr3 \
	  -o rdp-sidecar $(SIDECAR_SRC) \
	  $(STATIC_LIBS) -lz -lobjc \
	  -framework CoreFoundation -framework Foundation -framework CoreServices \
	  -framework Security -framework IOKit

sidecar-test: sidecar_test.c $(PURE_SRC) $(PURE_HDR)
	$(CC) -Wall -Wextra -O2 -o $@ sidecar_test.c $(PURE_SRC)

test: sidecar-test
	./sidecar-test

clean:
	rm -f rdp-spike rdp-sidecar sidecar-test *.ppm

.PHONY: clean test rdp-sidecar-static
