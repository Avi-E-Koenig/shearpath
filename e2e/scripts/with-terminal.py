#!/usr/bin/env python3
"""Runs a command on a terminal of its own and answers its password prompts (#186).

`pnpm auth:bootstrap` asks for the password on a terminal only, never from an argument, a pipe or
the environment (ADR 0022). The prod-mode browser tests need an administrator in CI, where nobody
types, so this plays the person at the keyboard: it answers each "password for …: " and "again: "
prompt with TERMINAL_ANSWER, then lets the command finish. Echo is off on the terminal, and the
answer is blanked out of anything the command prints, so it never reaches a log.

    TERMINAL_ANSWER=… python3 e2e/scripts/with-terminal.py <command> [args…]
"""
import os
import pty
import re
import select
import signal
import sys
import termios

PROMPT = re.compile(rb'(password for [^\r\n]*|again): (\x1b\[\d+G)?$')
TIMEOUT_SECONDS = 180

answer = os.environ.pop('TERMINAL_ANSWER', '')
if not answer or len(sys.argv) < 2:
    sys.exit('usage: TERMINAL_ANSWER=… with-terminal.py <command> [args…]')

pid, fd = pty.fork()
if pid == 0:
    attrs = termios.tcgetattr(0)
    attrs[3] &= ~termios.ECHO
    termios.tcsetattr(0, termios.TCSANOW, attrs)
    os.execvp(sys.argv[1], sys.argv[1:])

secret = answer.encode()
pending = b''
while True:
    ready, _, _ = select.select([fd], [], [], TIMEOUT_SECONDS)
    if not ready:
        os.kill(pid, signal.SIGTERM)
        sys.exit(f'no output for {TIMEOUT_SECONDS} s: gave up')
    try:
        data = os.read(fd, 4096)
    except OSError:  # the command closed its terminal
        break
    if not data:
        break
    sys.stdout.buffer.write(data.replace(secret, b'***'))
    sys.stdout.buffer.flush()
    pending = (pending + data)[-512:]
    if PROMPT.search(pending):
        os.write(fd, secret + b'\r')
        pending = b''

_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
