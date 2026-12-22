'' Prints "count 001" to "count 100" at 115200 the moment it starts, then the end marker, then
'' "still running" once a second. Needs a 5 MHz crystal.

CON
  _clkmode = xtal1 + pll16x
  _xinfreq = 5_000_000

OBJ
  out : "serial_out"

PUB main | line
  out.start
  repeat line from 1 to 100
    out.str(string("count "))
    out.number(line)
    out.str(string(13, 10))
  out.str(string("END_SESSION", 13, 10))
  repeat
    waitcnt(clkfreq + cnt)
    out.str(string("still running", 13, 10))
