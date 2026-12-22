'' An image that nearly fills the Propeller 1's 32 KB. Prints two lines at 115200 and the end marker.
'' The code and both lines are stored after the filler, so it prints nothing unless the far end of the
'' image arrived. Needs a 5 MHz crystal.

CON
  _clkmode = xtal1 + pll16x
  _xinfreq = 5_000_000

OBJ
  out : "serial_out"

PUB main
  out.start
  out.str(string("big image started", 13, 10))
  out.str(@farEnd)

DAT
filler        byte    $5A[31_900]
farEnd        byte    "big image complete", 13, 10, "END_SESSION", 13, 10, 0
