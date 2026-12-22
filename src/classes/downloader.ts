/** @format */

// this is our common logging mechanism
//  TODO: make it context/runtime option aware

'use strict';
import { Context } from '../utils/context';
import { getFlashLoaderBin, loadFileAsUint8Array, loadUint8ArrayFailed } from '../utils/files';
import { ObjectImage } from '../utils/imageUtils';
import { P1Image, readP1ImageFromFile } from '../utils/p1Image';
import { P1_LOAD_BAUD } from '../utils/p1Loader';
import { UsbSerial } from '../utils/usb.serial';

// Console logging control for debugging
const ENABLE_CONSOLE_LOG: boolean = false;

// Checksum control - set to true to enable P2 checksum validation for all downloads
// When false: Downloads use '~' terminator (immediate execution, no response)
// When true: RAM downloads use '?' terminator (checksum validation with '.' or '!' response)
const USE_CHECKSUM: boolean = true;

export class Downloader {
  private context: Context;
  private serialPort: UsbSerial;
  private _isDownloading: boolean = false;

  constructor(ctx: Context, serialPort: UsbSerial) {
    this.context = ctx;
    this.serialPort = serialPort;
  }

  public isDownloading(): boolean {
    return this._isDownloading;
  }

  /**
   * Handle protocol data during download.
   * Returns object with:
   *   - consumed: true if protocol message was found and handled
   *   - remainingData: if checksum was concatenated with app output, this contains the app output to route
   */
  public handleProtocolData(data: Buffer): { consumed: boolean; remainingData?: Buffer } {
    // latin1 preserves a 1:1 byte↔char mapping. Using utf8 here would replace
    // any non-ASCII byte with U+FFFD and, after re-encoding, expand each one to
    // three bytes (EF BF BD) — silently corrupting binary app output routed
    // downstream (e.g., debugger phase-1 packets concatenated with the checksum).
    const text = data.toString('latin1');

    if (text.includes('Prop_Ver')) {
      this.logMessage(`[DOWNLOAD PROTOCOL] P2 identification response consumed: ${text.trim()}`);
      return { consumed: true };
    }

    if (!USE_CHECKSUM) {
      return { consumed: false };
    }

    // P2 sends checksum then immediately starts user code, so '!' / '.' often
    // arrive as the first byte of a packet whose tail is binary app output.
    // Locate the checksum byte in the Buffer itself and slice with subarray —
    // any string round-trip would destroy the binary tail.
    let i = 0;
    while (
      i < data.length &&
      (data[i] === 0x20 || data[i] === 0x09 || data[i] === 0x0D || data[i] === 0x0A)
    ) {
      i++;
    }
    if (i >= data.length) {
      return { consumed: false };
    }

    const first = data[i];
    if (first !== 0x2E /* '.' */ && first !== 0x21 /* '!' */) {
      return { consumed: false };
    }

    const checksumChar = String.fromCharCode(first);
    this.logMessage(`[DOWNLOAD PROTOCOL] Checksum response consumed: ${checksumChar}`);

    this._isDownloading = false;
    this.logMessage(`[DOWNLOAD STATE] isDownloading = false (checksum received, P2 now executing user code)`);

    if (i + 1 < data.length) {
      const remainingBuffer = data.subarray(i + 1);
      const preview = remainingBuffer.toString('latin1', 0, Math.min(40, remainingBuffer.length));
      this.logMessage(
        `[DOWNLOAD PROTOCOL] Checksum concatenated with ${remainingBuffer.length} bytes of app output - routing app output: "${preview}..."`
      );
      return { consumed: true, remainingData: remainingBuffer };
    }

    return { consumed: true };
  }

  public async download(
    binaryFilespec: string,
    toFlash: boolean
  ): Promise<{ success: boolean; errorMessage?: string }> {
    const p1Image = readP1ImageFromFile(binaryFilespec, toFlash ? 'EEPROM' : 'RAM');
    if (p1Image !== null) return this.downloadP1(binaryFilespec, p1Image, toFlash);

    this._isDownloading = true;
    this.logMessage(`[DOWNLOAD STATE] isDownloading = true (download starting)`);

    try {
      let binaryImage: Uint8Array = loadFileAsUint8Array(binaryFilespec);
      const failedToLoad: boolean = loadUint8ArrayFailed(binaryImage) ? true : false;
      if (failedToLoad == false) {
        // Create ObjectImage to analyze the binary
        const imageAnalyzer = new ObjectImage('analyzer');
        imageAnalyzer.adopt(binaryImage);

        // Check if binary already has flash loader
        const hasFlashLoader = imageAnalyzer.hasFlashLoader();
        // Check if binary has debugger (indicates debug mode compilation)
        const hasDebugger = imageAnalyzer.hasDebugger();

        const fileExt = binaryFilespec.toLowerCase().endsWith('.binf') ? '.binf' : '.bin';
        this.logMessage(`  -- Loading ${fileExt} file: hasDebugger=${hasDebugger}, hasFlashLoader=${hasFlashLoader}`);

        let target: string = 'RAM';
        let actuallyWriteToFlash: boolean = toFlash;
        let needsP2ChecksumVerify: boolean = false;

        // If flash loader already present, don't add another one
        if (hasFlashLoader && toFlash) {
          this.logMessage(`  -- Flash loader already present in binary, using regular download`);
          actuallyWriteToFlash = false;
          target = 'FLASH (pre-loaded)';
        }

        if (actuallyWriteToFlash) {
          target = 'FLASH';
          const originalSize = binaryImage.length;
          binaryImage = await this.insertP2FlashLoader(binaryImage, hasDebugger);
          this.logMessage(
            `  -- load image w/flasher = (${binaryImage.length}) bytes (original: ${originalSize} bytes), debug=${hasDebugger}`
          );
          this.logMessage(
            `  -- Composite aligned? ${binaryImage.length % 4 === 0 ? 'YES' : `NO (mod 4 = ${binaryImage.length % 4})`}`
          );
        }

        // Log binary info for diagnostics
        const rawBytes = Array.from(binaryImage.slice(0, 16))
          .map((b) => '0x' + b.toString(16).padStart(2, '0'))
          .join(' ');
        this.logMessage(`  -- First 16 bytes: ${rawBytes}`);
        this.logMessage(`  -- Binary size: ${binaryImage.length} bytes`);

        // Checksum decision logic:
        // 1. Flash downloads NEVER use P2 checksum (it interferes with the flash loader)
        // 2. RAM downloads use checksum based on USE_CHECKSUM constant
        if (actuallyWriteToFlash) {
          needsP2ChecksumVerify = false;
          this.logMessage(`  -- ${target} download WITHOUT P2 checksum (flash loader handles integrity)`);
        } else {
          needsP2ChecksumVerify = USE_CHECKSUM;
          this.logMessage(
            `  -- ${target} download ${
              USE_CHECKSUM ? 'with checksum validation' : 'WITHOUT P2 checksum (USE_CHECKSUM=false)'
            }`
          );
        }

        // Append checksum for P2 validation (RAM downloads only)
        if (needsP2ChecksumVerify) {
          // Pad to long boundary
          const originalLength = binaryImage.length;
          if (binaryImage.length % 4 !== 0) {
            const padBytes = 4 - (binaryImage.length % 4);
            const paddedImage = new Uint8Array(binaryImage.length + padBytes);
            paddedImage.set(binaryImage);
            // Padding bytes are already 0 by default
            binaryImage = paddedImage;
            this.logMessage(`  -- Padded with ${padBytes} zero bytes (${originalLength} -> ${binaryImage.length})`);
          } else {
            this.logMessage(`  -- No padding needed, already aligned (${originalLength} bytes)`);
          }

          // Calculate sum of all longs
          let sum = 0;
          for (let i = 0; i < binaryImage.length; i += 4) {
            const long =
              binaryImage[i] | (binaryImage[i + 1] << 8) | (binaryImage[i + 2] << 16) | (binaryImage[i + 3] << 24);
            sum = (sum + long) >>> 0;
          }

          // Calculate checksum that makes sum = 'Prop' (0x706F7250)
          const targetSum = 0x706f7250; // This is the magic value for P2 checksum validation
          const checksum = (targetSum - sum) >>> 0;

          // Append checksum as little-endian bytes
          const checksumBytes = new Uint8Array(4);
          checksumBytes[0] = checksum & 0xff;
          checksumBytes[1] = (checksum >> 8) & 0xff;
          checksumBytes[2] = (checksum >> 16) & 0xff;
          checksumBytes[3] = (checksum >> 24) & 0xff;

          const finalImage = new Uint8Array(binaryImage.length + 4);
          finalImage.set(binaryImage);
          finalImage.set(checksumBytes, binaryImage.length);
          binaryImage = finalImage;

          this.logMessage(`  -- Binary sum before checksum: 0x${sum.toString(16).padStart(8, '0')}`);
          this.logMessage(
            `  -- Appended checksum: 0x${checksum.toString(16).padStart(8, '0')} (bytes: ${Array.from(checksumBytes)
              .map((b) => '0x' + b.toString(16).padStart(2, '0'))
              .join(' ')})`
          );
          this.logMessage(`  -- Final size with P2 checksum: ${binaryImage.length} bytes`);
        } else {
          this.logMessage(
            `  -- Final size (no P2 checksum, flash loader handles integrity): ${binaryImage.length} bytes`
          );
        }
        //downloaderTerminal.sendText(`# Downloading [${filenameToDownload}] ${binaryImage.length} bytes to ${target}`);
        // write to USB PropPlug
        let usbPort: UsbSerial;
        let errMsg: string = '';
        let noDownloadError: boolean = true;
        try {
          const isP2 = await this.serialPort.deviceIsPropellerV2();
          this.logMessage(`  -- Device check: P2 found = ${isP2}`);
          if (isP2) {
            const downloadResult = await this.serialPort.download(binaryImage, needsP2ChecksumVerify);
            // Check if checksum verification was requested and handle result
            if (needsP2ChecksumVerify) {
              const checksumStatus = this.serialPort.getChecksumStatus();
              this.logMessage(
                `  -- Checksum status: verified=${checksumStatus.verified}, valid=${checksumStatus.valid}`
              );
              if (checksumStatus.verified) {
                this.logMessage(`  -- Checksum verification: ${checksumStatus.valid ? 'PASSED' : 'FAILED'}`);
                if (!checksumStatus.valid) {
                  // Checksum failed - P2 is there but download is corrupted
                  errMsg = 'P2 checksum verification FAILED (! received) - download corrupted';
                  noDownloadError = false;
                  // Don't throw, just set error and continue
                }
              } else {
                // Verification was ASKED FOR and did not happen. Reporting success here
                // would claim a CRC we never observed — the caller cannot tell the
                // difference, and "Download completed successfully" would be printed over
                // an unverified image. The P2 always answers '?' with '.' or '!', so
                // silence means the protocol is out of sync, not that all is well.
                this.logMessage(`  -- Checksum verification: No response from P2`);
                errMsg = 'P2 checksum verification did not complete (no . or ! received) - download unverified';
                noDownloadError = false;
              }
            }
          } else {
            //downloaderTerminal.sendText(`# ERROR: No Propller v2 found`);
            errMsg = 'No Propeller v2 device found - check connection and try again';
            noDownloadError = false;
          }
          //this.testDownloadFile(usbPort);
        } catch (error) {
          noDownloadError = false;
          if (error instanceof Error) {
            errMsg = `Dnld: Error thrown: ${error.toString()}`;
          } else {
            // Handle the case where error is not an Error object
            errMsg = `Dnld: Non-error thrown: ${JSON.stringify(error)}`;
          } // Re-throw the error if you want to fail
        } finally {
          if (errMsg.length > 0) {
            this.logMessage(errMsg);
            //downloaderTerminal.sendText(`# ERROR: ${errMsg}`);
          }
          // NOTE: Don't close serial port - MainWindow manages it and needs it for debug operations
          // The port will be reused for debug communications after download completes
        }
        return { success: noDownloadError, errorMessage: noDownloadError ? undefined : errMsg };
      }
      return { success: false, errorMessage: 'Failed to load binary file' };
    } finally {
      this._isDownloading = false;
      this.logMessage(`[DOWNLOAD STATE] isDownloading = false (download complete/failed)`);
    }
  }

  /**
   * The rate the terminal uses for a Propeller 1 program: -b, or 115200. The Serial Baud Rate
   * preference is for a P2, and its default cannot be told apart from a value the user chose.
   */
  public p1RunBaud(): number {
    const { debugBaudRateFromCLI, debugBaudrate } = this.context.runEnvironment;
    return debugBaudRateFromCLI && debugBaudrate ? debugBaudrate : P1_LOAD_BAUD;
  }

  /**
   * Does not raise isDownloading(): that has received data searched for P2 replies, and all that
   * arrives during a P1 load is the program's own output.
   */
  private async downloadP1(
    filePath: string,
    image: P1Image,
    toEeprom: boolean
  ): Promise<{ success: boolean; errorMessage?: string }> {
    if (!image.usable) {
      return { success: false, errorMessage: `${filePath} is a Propeller 1 image that cannot be loaded: ${image.reason}` };
    }
    const result = await this.serialPort.downloadP1({ image: image.payload, toEeprom, runBaud: this.p1RunBaud() });
    if (result.ok) return { success: true };
    switch (result.stage) {
      case 'connect': {
        const port = this.context.runEnvironment.selectedPropPlug;
        return { success: false, errorMessage: `${filePath} is a Propeller 1 image; ${result.message} on ${port}` };
      }
      case 'run':
        return {
          success: false,
          errorMessage: `The Propeller 1 program is running, but its serial rate could not be set: ${result.message}`
        };
      default:
        return { success: false, errorMessage: `Propeller 1 load failed: ${result.message}` };
    }
  }

  public async insertP2FlashLoader(binaryImage: Uint8Array, enableDebug: boolean = false): Promise<Uint8Array> {
    // PNut insert_flash_loader:
    const objImage = new ObjectImage('bin-w/loader');
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const debugPinRx: number = 63; // default maybe overridden by code
    let debugPinTx: number = 62; //default maybe overridden by code
    /*
      const overrideDebugPinTx = await findDebugPinTx();
      if (overrideDebugPinTx !== null) {
        this.logMessage(
          `  -- insertFL default=(${debugPinTx}) but found debugPinTx=(${overrideDebugPinTx}) in Spin2 src`
        );
        debugPinTx = overrideDebugPinTx;
      }
      this.logMessage(`  -- insertFL using - debugPinTx=(${debugPinTx})`);
      */
    objImage.adopt(binaryImage);
    // pad object to next long
    while (objImage.offset & 0b11) {
      objImage.append(0);
    }
    // Remember the padded size
    const paddedBinaryLength = objImage.offset;
    const _checksum_ = 0x04;
    const _debugnop_ = 0x08;
    const _NOP_INSTRU_ = 0;
    const flashLoaderBin: Uint8Array = getFlashLoaderBin(this.context);
    const flashLoaderLength = flashLoaderBin.length;
    // move object upwards to accommodate flash loader
    this.logMessage(`  -- move object up - flashLoaderLength=(${flashLoaderLength}) bytes`);
    this.moveObjectUp(objImage, flashLoaderLength, 0, objImage.offset);
    // install flash loader
    this.logMessage(`  -- load flash loader`);
    objImage.rawUint8Array.set(flashLoaderBin, 0);
    // Use the padded length, not the original length!
    objImage.setOffsetTo(flashLoaderLength + paddedBinaryLength);
    // Set debug mode based on whether debugger was detected in the binary
    if (enableDebug) {
      // debug is on - set the debug pin in the flash loader
      const debugInstru = objImage.readLong(_debugnop_);
      objImage.replaceLong(debugInstru | debugPinTx, _debugnop_);
      this.logMessage(`  -- Flash loader debug enabled with TX pin ${debugPinTx}`);
    } else {
      // debug is off
      objImage.replaceLong(_NOP_INSTRU_, _debugnop_);
      this.logMessage(`  -- Flash loader debug disabled`);
    }
    // compute negative sum of all data
    const checkSum: number = objImage.flasherChecksum();
    // insert checksum into loader
    objImage.replaceLong(checkSum, _checksum_);
    // return only the active portion of the array
    return objImage.rawUint8Array.subarray(0, objImage.offset);
  }

  public moveObjectUp(objImage: ObjectImage, destOffset: number, sourceOffset: number, nbrBytes: number) {
    const currOffset = objImage.offset;
    this.logMessage(`* moveObjUp() from=(${sourceOffset}), to=(${destOffset}), length=(${nbrBytes})`);
    if (currOffset + nbrBytes > ObjectImage.MAX_SIZE_IN_BYTES) {
      // [error_pex]
      throw new Error('Program exceeds 1024KB');
    }
    for (let index = 0; index < nbrBytes; index++) {
      const invertedIndex = nbrBytes - index - 1;
      objImage.replaceByte(objImage.read(sourceOffset + invertedIndex), destOffset + invertedIndex);
    }
    this.logMessage(`* moveObjUp()offset (${currOffset}) -> (${currOffset + destOffset}) `);
    objImage.setOffsetTo(currOffset + destOffset);
  }

  // ----------------------------------------------------------------------

  private logMessage(message: string): void {
    // ALWAYS log downloader messages - they're critical for debugging
    // Use console.log directly to ensure visibility
    if (ENABLE_CONSOLE_LOG) console.log(`[DOWNLOADER] ${message}`);

    // Also send to logger if enabled
    if (this.context.runEnvironment.loggingEnabled) {
      this.context.logger.forceLogMessage('Dnldr: ' + message);
    }
  }

  /**
   * Controlled console logging for static methods - only outputs when ENABLE_CONSOLE_LOG is true
   */
  private static logConsoleMessageStatic(...args: any[]): void {
    if (ENABLE_CONSOLE_LOG) {
      console.log(...args);
    }
  }

  /**
   * Controlled console logging for instance methods - only outputs when ENABLE_CONSOLE_LOG is true
   */
  private logConsoleMessage(...args: any[]): void {
    if (ENABLE_CONSOLE_LOG) {
      console.log(...args);
    }
  }
}
