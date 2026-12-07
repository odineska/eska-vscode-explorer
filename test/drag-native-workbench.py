"""Drag only between two windows belonging to this isolated X11 VS Code host."""
import ctypes as c
from ctypes.util import find_library
import json
import subprocess
import sys
import time

pid = int(sys.argv[1])
x = c.CDLL(find_library("X11"))
xt = c.CDLL(find_library("Xtst"))
x.XOpenDisplay.restype = c.c_void_p
display = c.c_void_p(x.XOpenDisplay(None))
assert display
x.XDefaultRootWindow.restype = c.c_ulong
root = c.c_ulong(x.XDefaultRootWindow(display))

if sys.argv[2] == "arrange":
    import re
    lines = subprocess.check_output(["xwininfo","-root","-children"],text=True)
    windows = []
    for match in re.finditer(r'^\s*(0x[0-9a-f]+) "([^"]+)".*? (\d+)x(\d+)\+',lines,re.M):
        xid,title,width,height=match.groups()
        if int(width)<200 or int(height)<100: continue
        meta=subprocess.check_output(["xprop","-id",xid,"_NET_WM_PID"],text=True)
        if meta.strip().endswith("= "+str(pid)): windows.append((xid,title))
    assert len(windows)==2, ("expected two isolated workbench windows",len(windows))
    for xid,title in windows:
        if xid == windows[0][0]: left=0
        else: left=800
        x.XMoveResizeWindow(display,c.c_ulong(int(xid,16)),left,0,790,910)
    x.XSync(display,0)
    sys.exit(0)

source,destination=json.loads(sys.argv[2]),json.loads(sys.argv[3])

def move(point):
    xt.XTestFakeMotionEvent(display, -1, round(point["x"]), round(point["y"]), 0)
    x.XSync(display, 0)
    time.sleep(0.04)

def check_window():
    current = root
    while True:
        meta = subprocess.check_output(["xprop", "-id", hex(current.value), "_NET_WM_PID"], text=True)
        if meta.strip().endswith("= " + str(pid)):
            return
        returned, child = c.c_ulong(), c.c_ulong()
        coords = [c.c_int() for _ in range(4)]
        mask = c.c_uint()
        x.XQueryPointer(display,current,c.byref(returned),c.byref(child),
                        *(c.byref(value) for value in coords),c.byref(mask))
        if not child.value:
            raise RuntimeError("Pointer outside the isolated host")
        current = child

if len(sys.argv)>4:
    move(source)
    check_window()
    sys.exit(0)

for point in (destination, source):
    move(point)
    check_window()
xt.XTestFakeButtonEvent(display, 1, 1, 0)
try:
    for step in range(1, 17):
        move({axis:source[axis]+(destination[axis]-source[axis])*step/16 for axis in ("x","y")})
    time.sleep(.35)
    move({"x":destination["x"]+1,"y":destination["y"]})
    time.sleep(.25)
finally:
    xt.XTestFakeButtonEvent(display, 1, 0, 0)
    x.XSync(display, 0)
