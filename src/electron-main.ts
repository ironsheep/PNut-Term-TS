#!/usr/bin/env electron
/**
 * Electron Entry Point for PNut-Term-TS
 *
 * This file receives PRE-VALIDATED parameters from pnut-term-ts.ts
 * All validation and error checking has already been done.
 * This file's job is simply to create the Electron UI with the given parameters.
 */

import { app, BrowserWindow, dialog } from 'electron';
import { MainWindow } from './classes/mainWindow';
import { Logger } from './classes/logger';
import { Context } from './utils/context';
import { ExitCode, SHUTDOWN_DRAIN_TIMEOUT_MS } from './utils/exitCodes';
import * as fs from 'fs';
import * as os from 'os';

// Disable sandboxing - not needed for local-only content display
// This prevents SUID sandbox permission issues on Linux
app.commandLine.appendSwitch('no-sandbox');

// Main execution wrapper to handle early exit
(function main() {
  // Check if launched via double-click (GUI) vs command-line
  // On macOS, when double-clicked, stdin won't be a TTY and we'll be in the app bundle
  const isDoubleClicked = !process.stdin.isTTY && process.platform === 'darwin';
  const launchedFromAppBundle = process.cwd().includes('PNut-Term-TS.app/Contents');

  // If double-clicked, show informative dialog and exit
  if (isDoubleClicked || launchedFromAppBundle) {
    // Need to wait for app ready before showing dialog
    app.whenReady().then(() => {
      dialog.showMessageBoxSync({
        type: 'info',
        title: 'PNut-Term-TS - Command-Line Tool',
        message: 'This application must be run from Terminal',
        detail:
          'PNut-Term-TS is a command-line tool that operates on files in your current directory.\n\n' +
          'To use PNut-Term-TS:\n' +
          '1. Open Terminal\n' +
          '2. Navigate to your project directory (or create a new one):\n' +
          '   cd ~/Documents/MyP2Project\n' +
          '3. Run the command:\n' +
          '   pnut-term-ts [options]\n\n' +
          'Examples:\n' +
          '  pnut-term-ts --ram program.binary    # Download to RAM\n' +
          '  pnut-term-ts --flash program.binary  # Download to Flash\n' +
          '  pnut-term-ts                          # Open debug terminal\n\n' +
          'For convenience, add to your PATH:\n' +
          '  export PATH="/Applications/PNut-Term-TS.app/Contents/Resources/bin:$PATH"',
        buttons: ['OK']
      });
      app.quit();
    });
    // Prevent further execution
    return;
  }

  // GC PROFILING: Enable GC monitoring to detect pauses that delay serial receives
  if (global.gc) {
    const gcStats = { count: 0, totalTime: 0, maxPause: 0 };

    // Monitor GC via performance observer
    const { PerformanceObserver } = require('perf_hooks');
    const obs = new PerformanceObserver((list: any) => {
      const entries = list.getEntries();
      for (const entry of entries) {
        if (entry.entryType === 'gc') {
          gcStats.count++;
          gcStats.totalTime += entry.duration;
          if (entry.duration > gcStats.maxPause) {
            gcStats.maxPause = entry.duration;
          }

          // Warn if GC pause is significant (>10ms could delay serial)
          if (entry.duration > 10) {
            console.warn(
              `[GC PAUSE] 🔥 ${entry.kind} took ${entry.duration.toFixed(2)}ms - may delay serial receives!`
            );
          }
        }
      }
    });
    obs.observe({ entryTypes: ['gc'] });

    // Log summary every 30 seconds
    setInterval(() => {
      if (gcStats.count > 0) {
        console.log(
          `[GC STATS] Count: ${gcStats.count}, Total: ${gcStats.totalTime.toFixed(
            0
          )}ms, Max pause: ${gcStats.maxPause.toFixed(2)}ms`
        );
        gcStats.count = 0;
        gcStats.totalTime = 0;
        gcStats.maxPause = 0;
      }
    }, 30000);
  } else {
    // console.log('[GC MONITORING] Not enabled - run with --expose-gc to enable');
  }

  // Get the context file path from command line
  const args = process.argv.slice(2);
  const contextIndex = args.findIndex((arg) => arg === '--context');
  const contextFile = contextIndex !== -1 && args[contextIndex + 1] ? args[contextIndex + 1] : null;

  if (!contextFile) {
    console.error('❌ No context file provided. This file should be launched by pnut-term-ts.');
    process.exit(1);
  }

  // Read the validated context from the JSON file
  let contextData: any;
  try {
    const contextJson = fs.readFileSync(contextFile, 'utf-8');
    contextData = JSON.parse(contextJson);
  } catch (error) {
    console.error(`❌ Failed to read context file: ${contextFile}`, error);
    process.exit(1);
  }

  // Extract the validated configuration
  const config = contextData.runEnvironment;

  // Initialize logger with validated settings
  const logger = new Logger();

  // Recreate a context object for use in Electron process
  // This is a separate instance from the CLI process
  const electronContext = new Context();

  // Populate the context with validated data from CLI
  electronContext.runEnvironment.selectedPropPlug = config.selectedPropPlug || '';
  electronContext.runEnvironment.selectedPropPlugSerial = config.selectedPropPlugSerial || '';
  electronContext.runEnvironment.controlLine = config.controlLine || 'DTR';
  electronContext.runEnvironment.debugBaudrate = config.debugBaudrate || 2000000;
  electronContext.runEnvironment.debugBaudRateFromCLI = config.debugBaudRateFromCLI || false;
  electronContext.runEnvironment.downloadBaudrate = config.downloadBaudrate;
  electronContext.runEnvironment.downloadBaudRateFromCLI = config.downloadBaudRateFromCLI || false;
  electronContext.runEnvironment.developerModeEnabled = config.developerModeEnabled || false;
  electronContext.runEnvironment.verbose = config.verbose || false;
  electronContext.runEnvironment.ideMode = config.ideMode || false;
  electronContext.runEnvironment.rtsOverride = config.rtsOverride || false;
  electronContext.runEnvironment.matchVendorOnly = config.matchVendorOnly || false;
  electronContext.runEnvironment.quiet = config.quiet || false;
  electronContext.runEnvironment.serialPortDevices = config.serialPortDevices || [];
  electronContext.runEnvironment.usbTrafficLogging = config.usbTrafficLogging || false;
  electronContext.runEnvironment.usbTrafficCountsOnly = config.usbTrafficCountsOnly || false;
  electronContext.runEnvironment.serialDiagnostics = config.serialDiagnostics || false;
  electronContext.runEnvironment.usbLogFilePath = config.usbLogFilePath;
  // Headed batch termination: WindowRouter/MainWindow exit on the end-session
  // marker / DEBUG_END_SESSION when these are set (see --exit-on-end-session).
  electronContext.runEnvironment.exitOnEndSession = config.exitOnEndSession || false;
  electronContext.runEnvironment.headlessEndMarker = config.headlessEndMarker;
  electronContext.logger = logger;

  // Store download file specs separately since they're not in RuntimeEnvironment
  const ramFileSpec = config.ramFileSpec;
  const flashFileSpec = config.flashFileSpec;

  // Note: File existence is already checked in pnut-term-ts.ts before launching Electron

  // Suppress DevTools Autofill errors that don't apply to Electron
  app.commandLine.appendSwitch('disable-features', 'AutofillServerCommunication');
  app.commandLine.appendSwitch('disable-blink-features', 'Autofill');

  // Suppress Chromium's internal GPU warnings (harmless on Raspberry Pi)
  // This only suppresses Chrome's logs, not our application logs
  app.commandLine.appendSwitch('log-level', '3'); // 3 = FATAL only (suppresses ERROR and WARNING)

  // Prevent multiple instances
  const gotTheLock = app.requestSingleInstanceLock();

  if (!gotTheLock) {
    logger.warningMsg('Another instance is already running. Exiting.');
    app.quit();
  } else {
    app.on('second-instance', () => {
      // If someone tried to run a second instance, focus our window instead
      const mainWindow = (global as any).mainWindowInstance;
      if (mainWindow) {
        const win = mainWindow.getWindow();
        if (win) {
          if (win.isMinimized()) win.restore();
          win.focus();
        }
      }
    });

    // App event handlers
    // NOTE: window-all-closed is handled in mainWindow.ts which owns serial port cleanup.
    // A duplicate handler here would race with the async cleanup and quit before
    // the serial port is properly closed — leaving /dev/ttyUSB0 held open on Linux.

    app.on('activate', () => {
      // On macOS, re-create window when dock icon is clicked
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });

    // Signal handlers for external control when running in background
    // SIGUSR1 - Reset hardware via DTR/RTS
    process.on('SIGUSR1', () => {
      logger.infoMsg('[SIGNAL] Received SIGUSR1 - Resetting hardware via DTR/RTS');
      const mainWindow = (global as any).mainWindowInstance;
      if (mainWindow) {
        mainWindow.resetHardware();
      } else {
        logger.errorMsg('[SIGNAL] Cannot reset - MainWindow not available');
      }
    });

    // SIGTERM - Graceful shutdown (drains in-flight saves/logs first)
    process.on('SIGTERM', () => {
      logger.infoMsg('[SIGNAL] Received SIGTERM - Initiating graceful shutdown');
      const mainWindow = (global as any).mainWindowInstance;
      // gracefulShutdown drains precious data, then closes the main window,
      // which triggers window-all-closed → app.exit(<resolved code>).
      if (mainWindow) {
        void mainWindow.gracefulShutdown('SIGTERM');
      } else {
        app.exit(ExitCode.OK);
      }
      // Backstop only — must outlast the drain window so we never kill an
      // in-flight save. If we ever reach it, the drain hung → FlushTimeout.
      setTimeout(() => app.exit(ExitCode.FlushTimeout), SHUTDOWN_DRAIN_TIMEOUT_MS + 6000);
    });

    // SIGINT - Handle Ctrl+C gracefully
    process.on('SIGINT', () => {
      logger.infoMsg('[SIGNAL] Received SIGINT - Initiating graceful shutdown');
      const mainWindow = (global as any).mainWindowInstance;
      if (mainWindow) {
        void mainWindow.gracefulShutdown('SIGINT');
      } else {
        app.exit(ExitCode.OK);
      }
      setTimeout(() => app.exit(ExitCode.FlushTimeout), SHUTDOWN_DRAIN_TIMEOUT_MS + 6000);
    });

    // Create main window when Electron is ready
    app.whenReady().then(() => {
      createMainWindow();
    });
  }

  async function createMainWindow() {
    try {
      // Pass the reconstructed context to MainWindow
      // This context was validated in the CLI process and passed via JSON
      const mainWindow = new MainWindow(electronContext);
      // Store globally for second-instance handling
      (global as any).mainWindowInstance = mainWindow;
      mainWindow.initialize();

      if (!electronContext.runEnvironment.quiet) {
        logger.verboseMsg('PNut-Term-TS Electron UI started');
        // logger.logMessage(`Pre-validated configuration received from CLI`);
        if (electronContext.runEnvironment.selectedPropPlug) {
          logger.verboseMsg(`Connected to device: ${electronContext.runEnvironment.selectedPropPlug}`);
        }
      }

      // If we have a download file, initiate download. downloadFileFromPath waits for the serial
      // connection to be fully ready, so there's no fixed delay to race the async connect (which
      // intermittently caused an undefined-port crash on tight exit→relaunch cycles).
      if (ramFileSpec) {
        logger.verboseMsg(`Downloading to RAM: ${ramFileSpec}`);
        void (async () => {
          try {
            await mainWindow.downloadFileFromPath(ramFileSpec, false);
          } catch (error) {
            logger.errorMsg(`Failed to download to RAM: ${error}`);
          }
        })();
      } else if (flashFileSpec) {
        logger.verboseMsg(`Downloading to FLASH or EEPROM: ${flashFileSpec}`);
        void (async () => {
          try {
            await mainWindow.downloadFileFromPath(flashFileSpec, true);
          } catch (error) {
            logger.errorMsg(`Failed to download to FLASH or EEPROM: ${error}`);
          }
        })();
      }
    } catch (error) {
      logger.errorMsg(`Failed to create main window: ${error}`);
      app.exit(ExitCode.InternalError); // no window, so app.quit() would exit 0

    }
  }

  // Handle uncaught exceptions. app.quit() alone exits with whatever code was set — usually OK,
  // so a crash read as success. The window's shutdown path exits with its shutdownExitCode, so
  // escalate that first; with no window there is no such path, so exit directly.
  process.on('uncaughtException', (error) => {
    logger.errorMsg(`Uncaught exception: ${error instanceof Error ? (error.stack ?? error.message) : error}`);
    const mainWindow = (global as any).mainWindowInstance;
    if (mainWindow && typeof mainWindow.reportInternalError === 'function') {
      const code = mainWindow.reportInternalError();
      logger.errorMsg(`Exiting with code ${code}${code === ExitCode.InternalError ? ' (internal error)' : ''}`);
      app.quit();
    } else {
      app.exit(ExitCode.InternalError);
    }
  });

  process.on('unhandledRejection', (reason, promise) => {
    logger.errorMsg(`Unhandled rejection at: ${promise}, reason: ${reason}`);
  });
})(); // End of main function wrapper
