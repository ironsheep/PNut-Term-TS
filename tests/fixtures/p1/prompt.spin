'' Prints a prompt with no line ending, waits 5 seconds, and finishes its line. Five seconds later it
'' prints the end marker, also with no line ending, and stops. Needs a 5 MHz crystal.

CON
  _clkmode = xtal1 + pll16x
  _xinfreq = 5_000_000

OBJ
  out : "serial_out"

PUB main
  out.start
  out.str(string("prompt started", 13, 10))
  out.str(string("Enter a number: "))
  waitcnt(clkfreq * 5 + cnt)
  out.str(string("42", 13, 10))
  waitcnt(clkfreq * 5 + cnt)
  out.str(string("END_SESSION"))
  repeat
    waitcnt(clkfreq + cnt)
