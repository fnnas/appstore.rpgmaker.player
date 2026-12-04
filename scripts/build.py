"""Build a deterministic FPK from this checkout using Python 3."""
import argparse
import gzip
import hashlib
import io
import re
import subprocess
import tarfile
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SDK_URL = "https://registry.npmjs.org/@trimjs/web-app/-/web-app-0.7.0.tgz"
SDK_ARCHIVE_HASH = "fbb0704664e9a5d23887183fb2132606e4fcd445b55d689840f2bb015fedb86a"
SDK_HASH = "589e8d1dd5ffce5ac033b9aab54d61f72d39acab3373fc63eeef6d4ef89b65fd"
RE2_URL = "https://registry.npmjs.org/re2js/-/re2js-2.10.0.tgz"
RE2_HASH = "5c208af14c130ec211e69c2deb190b526785abf16435307c242f2125b9de206f"
LZ_STRING_URL = "https://registry.npmjs.org/lz-string/-/lz-string-1.5.0.tgz"
LZ_STRING_HASH = "ad640cf79fc54bc8035a66edd33974f1334db9ba079c8b845f13e5d54c5e011b"


def checked(data, expected):
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("The Trim web SDK checksum does not match.")
    return data


def sdk(local):
    if local:
        return checked(local.read_bytes(), SDK_HASH)
    with urllib.request.urlopen(SDK_URL, timeout=20) as response:
        data = checked(response.read(4 * 1024 * 1024), SDK_ARCHIVE_HASH)
    with tarfile.open(fileobj=io.BytesIO(data)) as package:
        with package.extractfile("package/dist/index.js") as entry:
            return checked(entry.read(), SDK_HASH)


def bundled_dependency(name, url, sha256, members, local):
    if local:
        data = local.read_bytes()
    else:
        with urllib.request.urlopen(url, timeout=20) as response:
            data = response.read(2 * 1024 * 1024)
    if hashlib.sha256(data).hexdigest() != sha256:
        raise ValueError(f"The {name} package checksum does not match.")
    files = {}
    with tarfile.open(fileobj=io.BytesIO(data)) as package:
        for member in ("package.json", "LICENSE", *members):
            with package.extractfile(f"package/{member}") as entry:
                files[f"node_modules/{name}/{member}"] = entry.read()
    return files


def archive(files, executables=()):
    result = io.BytesIO()
    with gzip.GzipFile(fileobj=result, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tar:
            directories = {str(parent) for name in files for parent in Path(name).parents if parent != Path(".")}
            for name in sorted(directory.replace("\\", "/") for directory in directories):
                info = tarfile.TarInfo(name)
                info.type, info.mode = tarfile.DIRTYPE, 0o755
                tar.addfile(info)
            for name, data in sorted(files.items()):
                info = tarfile.TarInfo(name)
                info.size = len(data)
                info.mode = 0o755 if name in executables else 0o644
                tar.addfile(info, io.BytesIO(data))
    return result.getvalue()


def sources(directory):
    return {
        file.relative_to(directory).as_posix(): file.read_bytes()
        for file in directory.rglob("*") if file.is_file()
    }


def build_revision():
    commands = (
        ("rev-parse", "--show-prefix", "--short=7", "HEAD"),
        ("status", "--porcelain=v1", "--untracked-files=normal"),
    )
    try:
        head, status = (
            subprocess.run(("git", *args), cwd=ROOT, check=True, capture_output=True).stdout
            for args in commands
        )
    except (OSError, subprocess.CalledProcessError):
        return b""
    match = re.fullmatch(rb"\r?\n([0-9a-f]{7,64})\r?\n?", head)
    if not match:
        return b""
    return match[1] + (b"+" if status else b"")


def build(output, local_sdk, local_regex=None, local_lz_string=None):
    runtime = sources(ROOT / "app")
    revision = build_revision()
    marker = b"<!-- build revision -->"
    badge = b'<code class="build-revision">' + revision + b"</code>" if revision else b""
    runtime["public/index.html"] = runtime["public/index.html"].replace(marker, badge, 1)
    runtime.update(bundled_dependency("re2js", RE2_URL, RE2_HASH, ("build/index.js", "build/index.umd.js"), local_regex))
    runtime.update(bundled_dependency("lz-string", LZ_STRING_URL, LZ_STRING_HASH, ("libs/lz-string.js",), local_lz_string))
    runtime["public/trim-web-app.js"] = sdk(local_sdk)
    content = sources(ROOT / "package")
    content["i18n/en-US"] = content["i18n/en"]
    for size, filename in [(64, "ICON.PNG"), (256, "ICON_256.PNG")]:
        runtime[f"ui/images/icon_{size}.png"] = content[filename]
    content["app.tgz"] = app = archive(runtime)
    manifest = content["manifest"].decode()
    version = re.search(r"^version=([0-9]+(?:\.[0-9]+){2})$", manifest, re.MULTILINE)[1]
    content["manifest"] = f"{manifest.rstrip()}\nchecksum={hashlib.md5(app).hexdigest()}\n".encode()
    content["cmd/main"] = content["cmd/main"].replace(b"\r\n", b"\n")
    hook = b"#!/bin/bash\nexit 0\n"
    for verb in ("install", "config", "upgrade", "uninstall"):
        for stage in ("init", "callback"):
            content[f"cmd/{verb}_{stage}"] = hook
    package = archive(content, {name for name in content if name.startswith("cmd/")})
    output.mkdir(parents=True, exist_ok=True)
    target = output / f"appstore.rpgmaker.player.{version}.all.fpk"
    target.write_bytes(package)
    target.with_suffix(".fpk.sha256").write_text(f"{hashlib.sha256(package).hexdigest()}  {target.name}\n", encoding="ascii")
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    parser.add_argument("--sdk", type=Path, help="use a local copy of the pinned SDK distribution")
    parser.add_argument("--re2-archive", type=Path, help="use a local copy of the pinned RE2JS tarball")
    parser.add_argument("--lz-string-archive", type=Path, help="use a local copy of the pinned LZ-String tarball")
    args = parser.parse_args()
    print(build(args.out, args.sdk, args.re2_archive, args.lz_string_archive))
