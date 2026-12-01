// evpipe: copy stdin to an evdev node in whole input_event records.
// A pipe can split a write anywhere; evdev rejects anything that is not a
// multiple of sizeof(struct input_event) with EINVAL. This buffers until a
// whole record is in hand, then writes it.
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <linux/input.h>
#include <unistd.h>

int main(int argc, char **argv) {
  if (argc < 2) return 2;
  int fd = open(argv[1], O_WRONLY);
  if (fd < 0) return 1;
  signal(SIGPIPE, SIG_IGN);
  signal(SIGHUP, SIG_IGN);
  // Tell the host the device is open: anything it writes before this would queue and land in a burst.
  write(1, "ready\n", 6);
  char buf[sizeof(struct input_event) * 64];
  size_t have = 0;
  for (;;) {
    ssize_t n = read(0, buf + have, sizeof buf - have);
    if (n < 0 && errno == EINTR) continue;
    if (n < 0) { fprintf(stderr, "evpipe: read: %s\n", strerror(errno)); return 3; }
    if (n == 0) break;
    have += (size_t)n;
    size_t whole = have - have % sizeof(struct input_event);
    if (whole) {
      if (write(fd, buf, whole) < 0) { fprintf(stderr, "evpipe: write: %s\n", strerror(errno)); return 4; }
      for (size_t i = whole; i < have; i++) buf[i - whole] = buf[i];
      have -= whole;
    }
  }
  return 0;
}
