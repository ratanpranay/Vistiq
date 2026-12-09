"""Vistiq Studio.exe: the Vistiq launcher in its Studio flavour."""
import os
import sys

os.environ["VISTIQ_FLAVOR"] = "studio"

import launcher  # noqa: E402

if __name__ == "__main__":
    import multiprocessing
    multiprocessing.freeze_support()     # a helper process started by a library must not open a second Vistiq (Mac Dock)
    sys.exit(launcher.main())
