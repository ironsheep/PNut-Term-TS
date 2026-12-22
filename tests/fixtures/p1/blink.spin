CON
  _clkmode = xtal1 + pll16x
  _xinfreq = 5_000_000
VAR
  long stack[8]
PUB main
  dira[16]~~
  repeat
    !outa[16]
    waitcnt(clkfreq/2 + cnt)
