"""Transient, click-through Windows feedback. No changes to system cursors."""
import ctypes as c
from ctypes import wintypes as w
import threading
import time
import sys

_lock = threading.Lock()
_worker = None
_until = _pointer_until = 0.0


def pulse(pointer=False):
    global _worker, _until, _pointer_until
    with _lock:
        _until = time.monotonic() + 2.4
        if pointer:
            _pointer_until = _until
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_render, daemon=True)
            _worker.start()


def _render():
    global _worker
    user = c.WinDLL("user32", use_last_error=True)
    gdi = c.WinDLL("gdi32", use_last_error=True)
    H, I = w.HANDLE, c.c_int
    ref = c.byref
    windows = []

    def bind(lib, name, result, *args):
        fn = getattr(lib, name)
        fn.argtypes, fn.restype = args, result
        return fn

    destroy = bind(user, "DestroyWindow", I, H)
    create = bind(user, "CreateWindowExW", H, w.DWORD, w.LPCWSTR, w.LPCWSTR, w.DWORD, I, I, I, I, H, H, H, H)
    position = bind(user, "SetWindowPos", I, H, H, I, I, I, I, I)
    update = bind(user, "UpdateLayeredWindow", I, H, H, H, H, H, H, I, H, I)
    dc = bind(gdi, "CreateCompatibleDC", H, H)(None)
    select = bind(gdi, "SelectObject", H, H, H)
    bitmap = bind(gdi, "CreateBitmap", H, I, I, I, I, H)
    delete = bind(gdi, "DeleteObject", I, H)
    monitor = bind(user, "MonitorFromPoint", H, w.POINT, I)
    info = bind(user, "GetMonitorInfoW", I, H, H)
    peek = bind(user, "PeekMessageW", I, H, H, I, I, I)

    def layer(x, y, width, height, pixels):
        # NOACTIVATE + LAYERED + TOOLWINDOW + TRANSPARENT
        hwnd = create(0x080800A0, "STATIC", "", 0x80000000, x, y, width, height, None, None, None, None)
        if not hwnd:
            raise c.WinError(c.get_last_error())
        windows.append(hwnd)
        user.SetWindowDisplayAffinity(H(hwnd), 0x11)
        image = bitmap(width, height, 1, 32, pixels)
        old = select(dc, image)
        try:
            blend = (c.c_ubyte * 4)(0, 0, 255, 1)
            if not update(hwnd, None, ref(w.POINT(x, y)), ref(w.SIZE(width, height)), dc, ref(w.POINT()), 0, ref(blend), 2):
                raise c.WinError(c.get_last_error())
        finally:
            select(dc, old)
            delete(image)
        if not position(hwnd, -1, x, y, width, height, 0x50):
            raise c.WinError(c.get_last_error())
        return hwnd

    def clear():
        while windows:
            destroy(windows.pop())

    try:
        bind(user, "SetThreadDpiAwarenessContext", H, H)(-4)
        shades = [bytes((a, a*145//255, a*39//255, a)) for a in (255,245,190,135,94,64,43,28,17,9,4,1)]
        n = len(shades)
        # Blue kite with a white keyline, offset from the native hotspot.
        icon = bytearray()
        for y in range(24):
            for x in range(24):
                edge = min(3*x-y, 3*y-x, 44-x-2*y, 44-2*x-y)
                icon.extend(bytes(4) if edge < 0 else b"\xff"*4 if edge < 5 else b"\xff\x79\x18\xff")
        last = marker = None
        msg, pt = w.MSG(), w.POINT()
        while True:
            with _lock:
                now = time.monotonic()
                if now >= _until:
                    _worker = None
                    return
                visible = now < _pointer_until
            while peek(ref(msg), None, 0, 0, 1):
                user.DispatchMessageW(ref(msg))
            if not user.GetCursorPos(ref(pt)):
                return
            current = monitor(pt, 2)
            if current != last:
                clear()
                marker = None
                data = (I*10)(40)
                if not info(current, data):
                    raise c.WinError(c.get_last_error())
                l, t, r, b = data[1:5]
                for colors, x, y in ((shades,l,t), (shades[::-1],r-n,b-n)):
                    layer(l, y, r-l, n, b"".join(color*(r-l) for color in colors))
                    layer(x, t+n, n, b-t-2*n, b"".join(colors)*(b-t-2*n))
                last = current
            if visible:
                x = pt.x + 10 if pt.x < r-35 else pt.x-25
                y = pt.y + 10 if pt.y < b-35 else pt.y-25
                if not marker:
                    marker = layer(x, y, 24, 24, bytes(icon))
                else:
                    position(marker, None, x, y, 0, 0, 0x15)
            elif marker:
                destroy(windows.pop())
                marker = None
            time.sleep(.016 if visible else .06)
    except Exception as error:
        print(f"Computer Control feedback unavailable: {error}", file=sys.stderr)
    finally:
        clear()
        bind(gdi, "DeleteDC", I, H)(dc)
