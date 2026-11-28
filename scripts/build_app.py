#!/usr/bin/env python3
"""Cross-platform entry point for building AGY Lab."""

import os
import sys
from pathlib import Path


def _is_wsl():
    if sys.platform != "linux":
        return False
    if os.environ.get("WSL_DISTRO_NAME") or os.environ.get("WSL_INTEROP"):
        return True
    try:
        return "microsoft" in Path("/proc/version").read_text(encoding="utf-8", errors="ignore").lower()
    except OSError:
        return False


def main():
    if sys.platform == "darwin":
        from platform_macos import main as platform_main
    elif sys.platform == "win32" or _is_wsl() or "--target" in sys.argv and "windows" in sys.argv:
        from platform_windows import main as platform_main
    else:
        raise SystemExit(f"Unsupported build platform: {sys.platform}")
    platform_main()


if __name__ == "__main__":
    main()
