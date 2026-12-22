'' Propeller 1 serial output, 115200 8N1 on P30. Its own cog sends, because Spin is too slow for this
'' rate. Needs a crystal clock: the internal oscillator is too inaccurate, or too slow.

CON
  TX_PIN = 30
  BAUD   = 115_200

VAR
  long  text                                  ' the string being sent; 0 when there is none
  byte  digits[4]

PUB start
'' Start sending. Call once, before anything else.
  bitTicks := clkfreq / BAUD
  cognew(@entry, @text)

PUB str(address)
'' Send a zero-terminated string, and return when it has been sent.
  text := address
  repeat while text

PUB number(value)
'' Send 0 to 999 as three digits.
  digits[0] := "0" + value / 100
  digits[1] := "0" + value / 10 // 10
  digits[2] := "0" + value // 10
  digits[3] := 0
  str(@digits)

DAT
              org     0
entry         mov     outa, txMask            ' high is the idle level: set it, then drive the pin
              mov     dira, txMask
              mov     bits, #10               ' idle for one character before the first
              mov     when, cnt
              add     when, bitTicks
:idle         waitcnt when, bitTicks
              djnz    bits, #:idle

waitText      rdlong  address_, par wz
        if_z  jmp     #waitText

sendByte      rdbyte  frame, address_ wz
        if_z  jmp     #finished
              add     address_, #1
              or      frame, #$100            ' stop bit
              shl     frame, #1               ' start bit
              mov     bits, #10
              mov     when, cnt
              add     when, bitTicks
:bit          shr     frame, #1 wc
              muxc    outa, txMask
              waitcnt when, bitTicks
              djnz    bits, #:bit
              jmp     #sendByte

finished      wrlong  zero, par
              jmp     #waitText

txMask        long    |< TX_PIN
bitTicks      long    0                       ' filled in before the cog is loaded
zero          long    0
address_      res     1
frame         res     1
bits          res     1
when          res     1
              fit     496
