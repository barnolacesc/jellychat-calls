# Linux WebKit TURN TLS compatibility

The disposable Playwright 1.65.1 WebKitGTK build failed to allocate a relay using `turns:` with the lab certificate authority. An isolated test reproduced the failure with a browser-created data channel and without Jellyfin, application signaling, camera permissions, or synthetic media.

- OpenSSL verified the Coturn hostname and the lab certificate chain. Chromium gathered a relay over the same TURN TLS route. Both Chromium and Linux WebKit gathered relay candidates over TURN UDP.
- Linux WebKit sent a TLS ClientHello. A disposable TLS 1.2 listener with the same certificate received `unknown_ca` from WebKit, while Chromium completed the handshake. The lab CA was installed in the Linux system trust store and Chromium’s NSS profile.
- This confirms a trust limitation in the tested Linux WebKit ICE environment with a private CA. It leaves WebKit behavior with a publicly trusted certificate and macOS/iOS Safari open. See the [WebKit TURN trust issue](https://bugs.webkit.org/show_bug.cgi?id=219274) for broader context.

The acceptance suite keeps certificate validation enabled. For the two-home pilot, use a TURN DNS name and complete trusted certificate chain. Verify decoded audio and video and a TURN TLS relay on the actual Safari device before listing that combination as supported.
