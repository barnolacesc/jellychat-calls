# Runtime image security review

Trivy scanned the exact registry digests on November 28, 2026, against a database refreshed that day. The pinned linux/amd64 and linux/arm64 images yielded the same advisory IDs and counts. This review gives one row per distinct advisory. Several advisories match more than one binary package. The plugin ZIP ships none of these images or runtime components. Reachability is assessed from documented component usage and the disposable lab topology.

| Image | Critical | High | Deployment relevance |
| --- | ---: | ---: | --- |
| Jellyfin 12.4 | 1 | 130 | Mandatory host, pinned image used by the lab. Use a vendor-supported Jellyfin host with current security fixes for Internet exposure. |
| Coturn 4.19.2-r0 Alpine | 0 | 7 | Optional TURN relay. These findings concern an OS XML library. Use an independently patched image and verify relay egress controls. |
| Caddy 2.11.9 Alpine | 0 | 2 | Local HTTPS and catalog fixture. No Caddy deployment is required. |

The upstream image tags still resolved to the scanned digests. A fixed package or upstream runtime does not establish that a new image is available. Microsoft rates CVE-2026-114146 Critical, while the Trivy output uses High. Treat the ASP.NET Core advisories as host-deployment concerns. Check the actual versions before a real-device pilot, and keep the test server private. See [Microsoft’s runtime guidance](https://github.com/dotnet/core/blob/main/release-notes/10.0/cve.md) and the [Debian critical libxml2 record](https://security-tracker.debian.org/tracker/CVE-2026-6653).

“None listed” means the scanner reported no fixed version for that component in this distribution. Findings were evaluated by component and preconditions without running exploitation tests.


## Jellyfin

Image: jellyfin/jellyfin:12.4@sha256:fea863d0cd9ec445985d9c75fc6ed64e38a1d2766cf0c250a33d553f4fc1b771

| Advisory | Affected package(s) | Scanner fix | Applicability and mitigation |
| --- | --- | --- | --- |
| [CVE-2025-69720](https://avd.aquasec.com/nvd/cve-2025-69720) | libtinfo6, ncurses-base, ncurses-bin | None listed | Requires a vulnerable terminal operation with controlled data. The headless serving path does not launch interactive terminal tooling. |
| [CVE-2026-107364](https://avd.aquasec.com/nvd/cve-2026-107364) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos KDC server input. The lab does not run a KDC. |
| [CVE-2026-107494](https://avd.aquasec.com/nvd/cve-2026-107494) | libssl3t64, openssl, openssl-provider-legacy | None listed | Requires OpenSSL QUIC frame handling. The Jellyfin lab serves HTTP via a separate TLS proxy. |
| [CVE-2026-109518](https://avd.aquasec.com/nvd/cve-2026-109518) | apt, libapt-pkg7.0 | 3.0.4 | Package download and retry path. Rebuild the image with the vendor fix, and avoid package installation in the serving container. |
| [CVE-2026-112315](https://avd.aquasec.com/nvd/cve-2026-112315) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos admin daemon's RPCSEC_GSS decoding. The lab does not run kadmind. |
| [CVE-2026-112316](https://avd.aquasec.com/nvd/cve-2026-112316) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Authenticated Kerberos admin RPC. The lab does not run kadmind. |
| [CVE-2026-112317](https://avd.aquasec.com/nvd/cve-2026-112317) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos KDC and its KDB keytab processing. The lab does not run a KDC. |
| [CVE-2026-112318](https://avd.aquasec.com/nvd/cve-2026-112318) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Authenticated Kerberos admin policy handling. The lab does not run kadmind. |
| [CVE-2026-112319](https://avd.aquasec.com/nvd/cve-2026-112319) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Authenticated Kerberos admin RPC allocations. The lab does not run kadmind. |
| [CVE-2026-112320](https://avd.aquasec.com/nvd/cve-2026-112320) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos admin GSS-RPC authentication. The lab does not run kadmind. |
| [CVE-2026-112321](https://avd.aquasec.com/nvd/cve-2026-112321) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos admin authentication initiation. The lab does not run kadmind. |
| [CVE-2026-112322](https://avd.aquasec.com/nvd/cve-2026-112322) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos admin connection-state cleanup. The lab does not run kadmind. |
| [CVE-2026-112323](https://avd.aquasec.com/nvd/cve-2026-112323) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos admin authentication initialization. The lab does not run kadmind. |
| [CVE-2026-113351](https://avd.aquasec.com/nvd/cve-2026-113351) | libexpat1 | None listed | Requires a consumer of Expat's parser-reset API. No plugin path to Expat was found. |
| [CVE-2026-114146](https://avd.aquasec.com/nvd/cve-2026-114146) | ASP.NET Core runtime | .NET 10.0.15 | ASP.NET Core host privilege elevation. Check Microsoft's affected-case guidance and upgrade Jellyfin's embedded host runtime. |
| [CVE-2026-114147](https://avd.aquasec.com/nvd/cve-2026-114147) | ASP.NET Core runtime | .NET 10.0.15 | ASP.NET Core host denial of service. Applicability depends on the installed components and use of affected APIs. Upgrade Jellyfin. |
| [CVE-2026-114149](https://avd.aquasec.com/nvd/cve-2026-114149) | ASP.NET Core runtime | .NET 10.0.15 | ASP.NET Core host denial of service. Treat untrusted HTTP exposure as relevant until the deployed host is checked and patched. |
| [CVE-2026-115506](https://avd.aquasec.com/nvd/cve-2026-115506) | libexpat1 | None listed | Requires untrusted entity parsing through Expat. Keep untrusted XML out of host media and metadata imports. |
| [CVE-2026-117610](https://avd.aquasec.com/nvd/cve-2026-117610) | libexpat1 | None listed | Requires Expat external-entity parsing. No plugin path was identified. |
| [CVE-2026-118370](https://avd.aquasec.com/nvd/cve-2026-118370) | libexpat1 | None listed | Requires a consumer parsing XML attributes with Expat. No plugin path was identified. |
| [CVE-2026-118380](https://avd.aquasec.com/nvd/cve-2026-118380) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos admin RPC with request integrity implications. The lab does not run kadmind. |
| [CVE-2026-119079](https://avd.aquasec.com/nvd/cve-2026-119079) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos KDC message decoding. The lab does not run a KDC. |
| [CVE-2026-119373](https://avd.aquasec.com/nvd/cve-2026-119373) | libsqlite3-0 | None listed | Requires the affected SQLite FTS5 path. Jellyfin uses SQLite. No plugin input path to FTS5 was demonstrated. |
| [CVE-2026-119374](https://avd.aquasec.com/nvd/cve-2026-119374) | libsqlite3-0 | None listed | Requires a corrupt SQLite FTS5 index. Protect state and refuse untrusted database files. |
| [CVE-2026-119379](https://avd.aquasec.com/nvd/cve-2026-119379) | libsqlite3-0 | None listed | Requires applying an attacker-controlled SQLite changeset. No such plugin operation was identified. |
| [CVE-2026-12064](https://avd.aquasec.com/nvd/cve-2026-12064) | curl, libcurl4t64 | None listed | SSH/SFTP/SCP client path. Avoid shell-client operations with untrusted URLs. |
| [CVE-2026-124709](https://avd.aquasec.com/nvd/cve-2026-124709) | libssl3t64, openssl, openssl-provider-legacy | None listed | Requires affected OpenSSL QUIC stream handling. The Jellyfin lab does not enable an OpenSSL QUIC listener. |
| [CVE-2026-124851](https://avd.aquasec.com/nvd/cve-2026-124851) | libzstd1 | 1.5.7+dfsg-1+deb13u1 | Requires affected zstd decoding of attacker-controlled input. No plugin path was identified. |
| [CVE-2026-16742](https://avd.aquasec.com/nvd/cve-2026-16742) | libsystemd0, libudev1 | None listed | Requires local systemd-homed interaction. The container does not run homed. |
| [CVE-2026-54369](https://avd.aquasec.com/nvd/cve-2026-54369) | libacl1 | None listed | Requires an ACL-changing process and locally controlled filesystem paths. Limit write access to mounts. |
| [CVE-2026-6653](https://avd.aquasec.com/nvd/cve-2026-6653) (Critical) | libxml2 | None listed | Native XML parser use-after-free. Relevant to host XML imports. No calling or catalog path into this library was demonstrated. |
| [CVE-2026-71199](https://avd.aquasec.com/nvd/cve-2026-71199) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos ticket authentication-data handling. No Kerberos integration is configured in the lab. |
| [CVE-2026-71200](https://avd.aquasec.com/nvd/cve-2026-71200) | libgssapi-krb5-2, libk5crypto3, libkrb5-3, libkrb5support0 | 1.21.3-5+deb13u2 | Kerberos KDC PKINIT processing. The lab does not run a KDC. |
| [CVE-2026-74860](https://avd.aquasec.com/nvd/cve-2026-74860) | libxml2 | None listed | Requires affected libxml2 Python bindings. No serving import of the bindings was identified. |
| [CVE-2026-76642](https://avd.aquasec.com/nvd/cve-2026-76642) | bsdutils, libblkid1, liblastlog2-2, libmount1, libsmartcols1, libuuid1, login, mount, util-linux | None listed | Privileged mount helper and post-hook path. Keep mount capabilities dropped. |
| [CVE-2026-78408](https://avd.aquasec.com/nvd/cve-2026-78408) | bsdutils, libblkid1, liblastlog2-2, libmount1, libsmartcols1, libuuid1, login, mount, util-linux | None listed | Requires namespace entry and cgroup authority. Keep namespace and host mounts restricted. |
| [CVE-2026-78409](https://avd.aquasec.com/nvd/cve-2026-78409) | bsdutils, libblkid1, liblastlog2-2, libmount1, libsmartcols1, libuuid1, login, mount, util-linux | None listed | Requires a privileged mount configuration and controllable paths. Keep host mounts and mount capabilities restricted. |
| [CVE-2026-78410](https://avd.aquasec.com/nvd/cve-2026-78410) | bsdutils, libblkid1, liblastlog2-2, libmount1, libsmartcols1, libuuid1, login, mount, util-linux | None listed | Requires restricted bind-mount handling and local control of a source path. No plugin route invokes it. |
| [CVE-2026-8458](https://avd.aquasec.com/nvd/cve-2026-8458) | curl, libcurl4t64 | None listed | libcurl connection reuse path. The plugin does not use libcurl. Review hosting components that do. |
| [CVE-2026-85091](https://avd.aquasec.com/nvd/cve-2026-85091) | zlib1g | 1:1.3.dfsg+really1.3.1-1+deb13u1 | Requires the affected zlib gzip-writing path. No explicit plugin path calls it. Patch through the host image. |
| [CVE-2026-86138](https://avd.aquasec.com/nvd/cve-2026-86138) | libxml2 | None listed | Requires a vulnerable native XML parsing path. No TURN packet-to-XML route was identified. Keep host XML and metadata sources trusted. |
| [CVE-2026-86139](https://avd.aquasec.com/nvd/cve-2026-86139) | libxml2 | None listed | Requires the libxml2 URI-escaping path. TURN signaling does not parse XML. Patch host components that use the library. |
| [CVE-2026-86140](https://avd.aquasec.com/nvd/cve-2026-86140) | libxml2 | None listed | Requires the affected XML element-formatting routine. Patch host components that use the library. |
| [CVE-2026-86142](https://avd.aquasec.com/nvd/cve-2026-86142) | libxml2 | None listed | Requires XPath/XPointer evaluation in a libxml2 consumer. No TURN packet or plugin path was identified. |
| [CVE-2026-86143](https://avd.aquasec.com/nvd/cve-2026-86143) | libxml2 | None listed | Requires the affected native XML write callback. No plugin or relay path to that callback was identified. |
| [CVE-2026-86144](https://avd.aquasec.com/nvd/cve-2026-86144) | libxml2 | None listed | Requires the affected XML parser configuration. Restrict server egress and patch through the vendor. |
| [CVE-2026-9538](https://avd.aquasec.com/nvd/cve-2026-9538) | perl-base | None listed | Requires Perl Archive::Tar to process an untrusted tar entry. The Jellyfin catalog uses .NET ZIP handling. |

## Coturn

Image: coturn/coturn:4.19.2-r0-alpine@sha256:974824bdefa8759b7aa4508daf5066fdd9f5411e925055b6132fb2904aecca01

| Advisory | Affected package(s) | Scanner fix | Applicability and mitigation |
| --- | --- | --- | --- |
| [CVE-2026-11979](https://avd.aquasec.com/nvd/cve-2026-11979) | libxml2 | 2.13.9-r5 | Requires invoking xmlcatalog on attacker-controlled data. Standalone Coturn does not use it for request handling. |
| [CVE-2026-86138](https://avd.aquasec.com/nvd/cve-2026-86138) | libxml2 | 2.13.9-r4 | Requires a vulnerable native XML parsing path. No TURN packet-to-XML route was identified. Keep host XML and metadata sources trusted. |
| [CVE-2026-86139](https://avd.aquasec.com/nvd/cve-2026-86139) | libxml2 | 2.13.9-r4 | Requires the libxml2 URI-escaping path. TURN signaling does not parse XML. Patch host components that use the library. |
| [CVE-2026-86140](https://avd.aquasec.com/nvd/cve-2026-86140) | libxml2 | 2.13.9-r4 | Requires the affected XML element-formatting routine. Patch host components that use the library. |
| [CVE-2026-86142](https://avd.aquasec.com/nvd/cve-2026-86142) | libxml2 | 2.13.9-r4 | Requires XPath/XPointer evaluation in a libxml2 consumer. No TURN packet or plugin path was identified. |
| [CVE-2026-86143](https://avd.aquasec.com/nvd/cve-2026-86143) | libxml2 | 2.13.9-r4 | Requires the affected native XML write callback. No plugin or relay path to that callback was identified. |
| [CVE-2026-86144](https://avd.aquasec.com/nvd/cve-2026-86144) | libxml2 | 2.13.9-r3 | Requires the affected XML parser configuration. Restrict server egress and patch through the vendor. |

## Caddy

Image: caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

| Advisory | Affected package(s) | Scanner fix | Applicability and mitigation |
| --- | --- | --- | --- |
| [CVE-2026-116587](https://avd.aquasec.com/nvd/cve-2026-116587) | github.com/go-jose/go-jose/v3 | None listed | Requires JWK processing through go-jose. The fixture Caddy only serves HTTPS and reverse proxies. Review public Caddy configs using JWT/JWK handlers. |
| [CVE-2026-78661](https://avd.aquasec.com/nvd/cve-2026-78661) | golang.org/x/net | 0.62.0 | Requires parsing attacker-controlled HTML through x/net/html. The fixture file server and proxy do not parse upstream HTML through that package. A fixed module needs a rebuilt Caddy binary. |
