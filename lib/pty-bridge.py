#!/usr/bin/env python3
# Runs a command in a pseudo-terminal and bridges it to pipes, so the dashboard can show
# a real terminal (tmux attached to an agent's window) in the browser.
#   pty-bridge.py <cols> <rows> <command> [args...]
# stdin -> terminal input, terminal output -> stdout, and fd 3 takes "cols rows\n" lines
# to resize. Standard library only; macOS and Linux.
import fcntl, os, select, signal, struct, sys, termios, pty

def winsize(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))

cols, rows, cmd = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3:]
pid, master = pty.fork()
if pid == 0:
    winsize(0, cols, rows)
    os.execvp(cmd[0], cmd)

winsize(master, cols, rows)
inputs, ctl = [0, master, 3], b''
try:
    while True:
        ready = select.select(inputs, [], [])[0]
        if master in ready:
            try:
                data = os.read(master, 65536)
            except OSError:
                break
            if not data:
                break
            view = memoryview(data)
            while view:
                view = view[os.write(1, view):]
        if 0 in ready:
            data = os.read(0, 65536)
            if not data:
                break
            os.write(master, data)
        if 3 in ready:
            data = os.read(3, 1024)
            if not data:
                inputs.remove(3)
                continue
            ctl += data
            while b'\n' in ctl:
                line, ctl = ctl.split(b'\n', 1)
                try:
                    c, r = (int(x) for x in line.split())
                    winsize(master, max(20, c), max(5, r))
                except (ValueError, OSError):
                    pass
finally:
    try:
        os.kill(pid, signal.SIGHUP)
    except OSError:
        pass
