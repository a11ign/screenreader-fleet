---
"@a11ign/screenreader-fleet": patch
---

`fleet:env` leaves a parked box (`a11y_parked`, A11-825) out of `A11Y_WORKERS` and names it on stderr with the date and reason. `--list` and the default fleet scope still include it. A mark that does not parse, or that sits on anything but a worker host, is refused. A parked box also keeps its own inventory name when the mark is above `ansible_host`, and a quoted, IP or `name:port` host key is read as that host's name.
