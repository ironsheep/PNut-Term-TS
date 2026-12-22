'' Sends 100 results, the end marker and 100 more lines at 115200 without pausing: about 0.3 s, so
'' many USB reads. A complete log ends with "burst complete". Needs a 5 MHz crystal.

CON
  _clkmode = xtal1 + pll16x
  _xinfreq = 5_000_000

OBJ
  out : "serial_out"

PUB main | line
  out.start
  repeat line from 1 to 100
    out.str(string("result "))
    out.number(line)
    out.str(string(" pass", 13, 10))
  out.str(string("END_SESSION", 13, 10))
  repeat line from 1 to 100
    out.str(string("after marker "))
    out.number(line)
    out.str(string(13, 10))
  out.str(string("burst complete", 13, 10))
