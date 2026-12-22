/* eslint-disable @typescript-eslint/no-explicit-any */
/** @format */

const ENABLE_CONSOLE_LOG: boolean = false; // Temporarily enabled for debugging settings
const ENABLE_DEBUGGER_WINDOWS: boolean = true; // Single-step debugger ready for testing (v0.9.26+)

// Export feature flags for use throughout the application
export const FEATURE_FLAGS = {
  ENABLE_DEBUGGER_WINDOWS: ENABLE_DEBUGGER_WINDOWS
} as const;

// Common runtime context shares by classes in Pnut-TS.

// src/utils/context.ts

('use strict');
import fs from 'fs';
import path from 'path';
import os from 'os';
import { Logger } from '../classes/logger';

export interface Actions {
  writeRAM: boolean;
  writeFlash: boolean;
  binFilename: string;
  binDirspec: string;
}

export interface PropPlugEntry {
  serialNumber: string;       // Unique identifier (e.g., "P9cektn7")
  vendorId: number;           // USB VID (0x0403 for FTDI)
  productId: number;          // USB PID (0x6015 for PropPlug)
  friendlyName: string;       // User-assigned label (e.g., "Workbench Plug")
  controlLine: 'DTR' | 'RTS'; // Per-device reset control line
  lastSeen: string;           // ISO timestamp of last enumeration
  lastUsed: string;           // ISO timestamp of last connection
}
export interface RuntimeEnvironment {
  serialPortDevices: string[];
  selectedPropPlug: string;
  selectedPropPlugSerial: string; // Serial number of selected PropPlug
  controlLine: 'DTR' | 'RTS'; // Active control line for current device
  logFilename: string;
  developerModeEnabled: boolean;
  debugBaudrate?: number; // Optional - only set if specified on command line
  debugBaudRateFromCLI: boolean; // True if -b was provided on command line
  // The rate we talk to the P2 BOOT LOADER at during a download. Distinct from the
  // serial baud above: the loader auto-bauds 9600..2,000,000, so this is purely our
  // choice, and 2,000,000 is the CEILING of that range rather than a requirement.
  // A transport that cannot hold 2 Mbaud (many non-Parallax adapters) has nowhere to
  // go without this. PNut exposes the same setting (EditorUnit.pas:529-531).
  downloadBaudrate?: number; // Optional - only set if specified on command line
  downloadBaudRateFromCLI: boolean; // True if --downloadbaud was provided
  ideMode: boolean;
  rtsOverride: boolean;
  resetOnConnection: boolean; // Control DTR/RTS reset on port open
  matchVendorOnly: boolean; // Match any FTDI device (0x0403), ignore PID
  loggingEnabled: boolean;
  loggingLevel: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE';
  logToFile: boolean;
  consoleMode: boolean;
  logToConsole: boolean;
  verbose: boolean;
  quiet: boolean;
  usbTrafficLogging: boolean;
  // -u writes a full hex/ASCII dump; this drops it to timestamps + byte counts so a
  // sustained-throughput capture stays a manageable size (see USBTrafficLogger.setCountsOnly).
  usbTrafficCountsOnly: boolean;
  serialDiagnostics: boolean; // --diag-serial: serial-channel troubleshooting detail
  usbLogFilePath?: string;
  // Headless mode options (for CI/AI agents)
  headlessMode?: boolean;
  headlessTimeout?: number; // seconds
  headlessEndMarker?: string[]; // termination phrases (default: ["END_SESSION", "DEBUG_END_SESSION"])
  // Headed batch mode: exit the whole app (after draining in-flight saves/logs)
  // when the end-session marker / DEBUG_END_SESSION sentinel is seen. The marker
  // phrases are shared with headlessEndMarker so both modes behave identically.
  exitOnEndSession?: boolean;
}
export interface UserPreferences {
  logging: {
    logDirectory: string;
    autoSaveDebug: boolean;
    newLogOnDtrReset: boolean;
    maxLogSize: string;
  };
  recordings: {
    recordingsDirectory: string;
  };
  screenshots: {
    screenshotDirectory: string;
  };
  terminal: {
    mode: string;
    colorTheme: string;
    fontSize: number;
    fontFamily: string;
    showCogPrefixes: boolean;
    localEcho: boolean;
  };
  serialPort: {
    controlLine: string; // @deprecated Use per-device controlLine from PropPlugEntry
    defaultPropPlug?: string; // Serial number of default PropPlug, or undefined for auto-detect
    defaultBaud: number;
    downloadBaud: number;
    resetOnConnection: boolean;
  };
  debugLogger: {
    scrollbackLines: number;
  };
  suppressedDirectoryWarnings?: string[]; // Directories to not warn about
  suppressScreenRecordingPrompt?: boolean; // macOS: user chose "Don't ask again" for SAVE WINDOW Screen Recording permission
}

export class Context {
  // Console logging control
  private static logConsoleMessageStatic(...args: any[]): void {
    if (ENABLE_CONSOLE_LOG) {
      console.log(...args);
    }
  }

  private logConsoleMessage(...args: any[]): void {
    if (ENABLE_CONSOLE_LOG) {
      console.log(...args);
    }
  }

  /**
   * Get platform-specific user global settings path
   * Windows: %APPDATA%\PNut-Term-TS\settings.json
   * Linux/Mac: ~/.pnut-term-ts-settings.json
   */
  private static getUserGlobalSettingsPath(): string {
    const platform = process.platform;

    if (platform === 'win32') {
      // Windows: Use AppData\Roaming to avoid permissions issues
      const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
      const settingsDir = path.join(appData, 'PNut-Term-TS');

      // Ensure directory exists
      if (!fs.existsSync(settingsDir)) {
        fs.mkdirSync(settingsDir, { recursive: true });
      }

      return path.join(settingsDir, 'settings.json');
    } else {
      // Linux/Mac: Use dotfile in home directory
      return path.join(os.homedir(), '.pnut-term-ts-settings.json');
    }
  }

  public libraryFolder: string;
  public extensionFolder: string;
  public currentFolder: string;
  public logger: Logger;
  public runEnvironment: RuntimeEnvironment;
  public actions: Actions;
  public preferences: UserPreferences;
  private userGlobalSettingsPath: string = '';
  private projectLocalSettingsPath: string = '';

  constructor(startupDirectory?: string) {
    this.runEnvironment = {
      selectedPropPlug: '',
      selectedPropPlugSerial: '',
      controlLine: 'DTR', // Default control line
      serialPortDevices: [],
      developerModeEnabled: false,
      logFilename: '',
      debugBaudrate: undefined, // No default - will be set from CLI or preferences
      debugBaudRateFromCLI: false, // Default: not specified on command line
      downloadBaudrate: undefined, // No default - will be set from CLI or preferences
      downloadBaudRateFromCLI: false, // Default: not specified on command line
      ideMode: false,
      rtsOverride: false, // Default to DTR unless IDE specifies RTS
      resetOnConnection: true, // Default to traditional mode (reset on connect)
      matchVendorOnly: false, // Default: require exact VID+PID match (0x0403:0x6015)
      loggingEnabled: false, // Default to false for production
      loggingLevel: 'INFO', // Default log level
      logToFile: false,
      logToConsole: true,
      verbose: false,
      quiet: false,
      consoleMode: false, // Default to no console delay
      usbTrafficLogging: false, // Default USB logging off
      usbTrafficCountsOnly: false, // full hex dump unless --usb-counts-only
      serialDiagnostics: false, // --diag-serial only; channel troubleshooting is opt-in
      usbLogFilePath: undefined
    };
    this.actions = {
      writeRAM: false,
      writeFlash: false,
      binFilename: '',
      binDirspec: ''
    };

    // Initialize default preferences
    this.preferences = {
      logging: {
        logDirectory: './logs/',
        autoSaveDebug: true,
        newLogOnDtrReset: true,
        maxLogSize: 'unlimited'
      },
      recordings: {
        recordingsDirectory: './recordings/'
      },
      screenshots: {
        screenshotDirectory: './screenshots/'
      },
      terminal: {
        mode: 'PST',
        colorTheme: 'green-on-black',
        fontSize: 14,
        fontFamily: 'default',
        showCogPrefixes: true,
        localEcho: false
      },
      serialPort: {
        controlLine: 'DTR',
        // 2,000,000 = the P2 debug system's universal default (see utils/usb.serial.ts).
        // A downloaded binary's own _baud_ overrides this anyway (utils/p2DebugHeader.ts).
        defaultBaud: 2000000,
        // The boot loader auto-bauds 9600..2,000,000 (P2 Silicon Doc, serial loader).
        // 2,000,000 is the TOP of that range — fast, and what Parallax hardware handles.
        // Lower it for an adapter that cannot sustain it; the P2 side adapts either way.
        downloadBaud: 2000000,
        resetOnConnection: true
      },
      debugLogger: {
        scrollbackLines: 1000
      }
    };

    let possiblePath = path.join(__dirname, '../lib');
    if (!fs.existsSync(possiblePath)) {
      possiblePath = path.join(__dirname, 'lib');
    }
    this.libraryFolder = possiblePath;
    possiblePath = path.join(__dirname, '../ext');
    if (!fs.existsSync(possiblePath)) {
      possiblePath = path.join(__dirname, 'ext');
    }
    this.extensionFolder = possiblePath;
    // Use provided startup directory, fallback to process.cwd() for compatibility
    this.currentFolder = startupDirectory || process.cwd();
    this.logger = new Logger();
    this.logger.setContext(this);

    // Set settings file paths
    this.userGlobalSettingsPath = Context.getUserGlobalSettingsPath();
    this.projectLocalSettingsPath = path.join(this.currentFolder, '.pnut-term-ts-settings.json');

    // Load settings with cascade: app defaults → user global → project local
    this.loadHierarchicalSettings();
  }

  /**
   * Load settings with hierarchical cascade:
   * 1. App defaults (already set in constructor)
   * 2. User global settings (override defaults)
   * 3. Project local settings (override user global)
   */
  private loadHierarchicalSettings(): void {
    // Start with app defaults (already initialized in constructor)
    const appDefaults = { ...this.preferences };

    // Layer 2: Load user global settings
    const userGlobalSettings = this.loadUserGlobalSettings();
    if (userGlobalSettings) {
      this.deepMerge(this.preferences, userGlobalSettings);
      this.logConsoleMessage(`[SETTINGS] Loaded user global from ${this.userGlobalSettingsPath}`);
    } else {
      this.logConsoleMessage(`[SETTINGS] No user global settings, using app defaults`);
    }

    // Layer 3: Load project local settings
    const projectLocalSettings = this.loadProjectLocalSettings();
    if (projectLocalSettings) {
      this.deepMerge(this.preferences, projectLocalSettings);
      this.logConsoleMessage(`[SETTINGS] Loaded project local from ${this.projectLocalSettingsPath}`);
    } else {
      this.logConsoleMessage(`[SETTINGS] No project local settings, using user global/defaults`);
    }

    // Sync important settings to runtime environment
    this.syncToRuntimeEnvironment();
  }

  /**
   * Load user global settings from platform-specific location
   */
  private loadUserGlobalSettings(): Partial<UserPreferences> | null {
    try {
      if (fs.existsSync(this.userGlobalSettingsPath)) {
        const data = fs.readFileSync(this.userGlobalSettingsPath, 'utf8');
        return JSON.parse(data);
      }
    } catch (error) {
      this.logConsoleMessage(`[SETTINGS] Error loading user global: ${error}`);
    }
    return null;
  }

  /**
   * Load project local settings from project directory
   */
  private loadProjectLocalSettings(): Partial<UserPreferences> | null {
    try {
      if (fs.existsSync(this.projectLocalSettingsPath)) {
        const data = fs.readFileSync(this.projectLocalSettingsPath, 'utf8');
        return JSON.parse(data);
      }
    } catch (error) {
      this.logConsoleMessage(`[SETTINGS] Error loading project local: ${error}`);
    }
    return null;
  }

  /**
   * Get user global settings (non-cascaded, user file only)
   * Returns defaults merged with user settings, but NOT project overrides
   */
  public getUserGlobalSettings(): UserPreferences {
    const userOnlySettings: UserPreferences = this.getAppDefaults();
    const userGlobal = this.loadUserGlobalSettings();
    if (userGlobal) {
      this.deepMerge(userOnlySettings, userGlobal);
    }
    return userOnlySettings;
  }

  /**
   * Deep merge source into target, recursively
   */
  private deepMerge(target: any, source: any): void {
    for (const key in source) {
      if (source.hasOwnProperty(key)) {
        if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
          // Ensure target has this nested object
          if (!target[key] || typeof target[key] !== 'object') {
            target[key] = {};
          }
          this.deepMerge(target[key], source[key]);
        } else {
          target[key] = source[key];
        }
      }
    }
  }

  /**
   * Sync preferences to runtime environment
   */
  private syncToRuntimeEnvironment(): void {
    if (this.preferences.serialPort && this.preferences.serialPort.resetOnConnection !== undefined) {
      this.runEnvironment.resetOnConnection = this.preferences.serialPort.resetOnConnection;
      this.logConsoleMessage(
        `[SETTINGS] Synced resetOnConnection to runtime: ${this.runEnvironment.resetOnConnection}`
      );
    } else {
      this.logConsoleMessage(
        `[SETTINGS] resetOnConnection not found in preferences, using default: ${this.runEnvironment.resetOnConnection}`
      );
    }
  }

  /**
   * Get app default settings (hardcoded defaults)
   */
  private getAppDefaults(): UserPreferences {
    return {
      logging: {
        logDirectory: './logs/',
        autoSaveDebug: true,
        newLogOnDtrReset: true,
        maxLogSize: 'unlimited'
      },
      recordings: {
        recordingsDirectory: './recordings/'
      },
      screenshots: {
        screenshotDirectory: './screenshots/'
      },
      terminal: {
        mode: 'PST',
        colorTheme: 'green-on-black',
        fontSize: 14,
        fontFamily: 'default',
        showCogPrefixes: true,
        localEcho: false
      },
      serialPort: {
        controlLine: 'DTR',
        // 2,000,000 = the P2 debug system's universal default (see utils/usb.serial.ts).
        // A downloaded binary's own _baud_ overrides this anyway (utils/p2DebugHeader.ts).
        defaultBaud: 2000000,
        // The boot loader auto-bauds 9600..2,000,000 (P2 Silicon Doc, serial loader).
        // 2,000,000 is the TOP of that range — fast, and what Parallax hardware handles.
        // Lower it for an adapter that cannot sustain it; the P2 side adapts either way.
        downloadBaud: 2000000,
        resetOnConnection: true
      },
      debugLogger: {
        scrollbackLines: 1000
      }
    };
  }

  /**
   * Calculate delta between current settings and defaults
   */
  private calculateDelta(current: any, defaults: any): any {
    const delta: any = {};

    for (const key in current) {
      if (current.hasOwnProperty(key)) {
        const currentValue = current[key];
        const defaultValue = defaults[key];

        if (currentValue && typeof currentValue === 'object' && !Array.isArray(currentValue)) {
          // Recursively calculate delta for nested objects
          const nestedDelta = this.calculateDelta(currentValue, defaultValue || {});
          if (Object.keys(nestedDelta).length > 0) {
            delta[key] = nestedDelta;
          }
        } else if (currentValue !== defaultValue) {
          // Value differs from default, include it
          delta[key] = currentValue;
        }
        // If equal to default, don't include it
      }
    }

    return delta;
  }

  /**
   * Save user global settings (only differences from app defaults)
   */
  public saveUserGlobalSettings(settings: UserPreferences): void {
    try {
      this.logConsoleMessage(`[SETTINGS] saveUserGlobalSettings called with:`, settings);

      const appDefaults = this.getAppDefaults();
      this.logConsoleMessage(`[SETTINGS] App defaults:`, appDefaults);

      // The known-device list shares this file but is changed only by the PropPlug methods
      // below; a list in `settings` is the one read at startup.
      const given: any = { ...settings };
      delete given.knownPropPlugs;

      const delta = this.calculateDelta(given, appDefaults);
      this.logConsoleMessage(`[SETTINGS] Calculated delta:`, delta);

      // Keep what the file holds that the caller did not give: the device list, and the
      // settings the Preferences dialog does not show.
      const saved: any = this.loadUserGlobalSettings() ?? {};
      for (const key of Object.keys(saved)) {
        if (!(key in given)) {
          delta[key] = saved[key];
        }
      }

      // If no differences, don't create/keep the file
      if (Object.keys(delta).length === 0) {
        if (fs.existsSync(this.userGlobalSettingsPath)) {
          fs.unlinkSync(this.userGlobalSettingsPath);
          this.logConsoleMessage(`[SETTINGS] Removed user global (matches defaults)`);
        } else {
          this.logConsoleMessage(`[SETTINGS] No user global file to remove (all settings match defaults)`);
        }
        return;
      }

      const data = JSON.stringify(delta, null, 2);
      this.logConsoleMessage(`[SETTINGS] Writing to file: ${data}`);

      // Ensure directory exists (Windows only)
      const dir = path.dirname(this.userGlobalSettingsPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      fs.writeFileSync(this.userGlobalSettingsPath, data, 'utf8');
      this.logConsoleMessage(`[SETTINGS] Saved user global to ${this.userGlobalSettingsPath}`);
    } catch (error) {
      this.logConsoleMessage(`[SETTINGS] Error saving user global: ${error}`);
    }
  }

  /**
   * Save project local settings (differences from user global)
   */
  public saveProjectLocalSettings(settings: Partial<UserPreferences>): void {
    try {
      // Remove keys with null/undefined values (un-overridden settings)
      const cleanedSettings = this.removeNullValues(settings);

      if (Object.keys(cleanedSettings).length === 0) {
        // No overrides, delete the file if it exists
        if (fs.existsSync(this.projectLocalSettingsPath)) {
          fs.unlinkSync(this.projectLocalSettingsPath);
          this.logConsoleMessage(`[SETTINGS] Removed project local (no overrides)`);
        }
        return;
      }

      const data = JSON.stringify(cleanedSettings, null, 2);
      fs.writeFileSync(this.projectLocalSettingsPath, data, 'utf8');
      this.logConsoleMessage(`[SETTINGS] Saved project local to ${this.projectLocalSettingsPath}`);
    } catch (error) {
      this.logConsoleMessage(`[SETTINGS] Error saving project local: ${error}`);
    }
  }

  /**
   * Remove null/undefined values recursively (for delta-save)
   */
  private removeNullValues(obj: any): any {
    const cleaned: any = {};
    for (const key in obj) {
      if (obj.hasOwnProperty(key)) {
        const value = obj[key];
        if (value === null || value === undefined) {
          continue; // Skip null/undefined
        }
        if (typeof value === 'object' && !Array.isArray(value)) {
          const nested = this.removeNullValues(value);
          if (Object.keys(nested).length > 0) {
            cleaned[key] = nested;
          }
        } else {
          cleaned[key] = value;
        }
      }
    }
    return cleaned;
  }

  /**
   * Reload hierarchical settings from disk (after project local file changed)
   */
  public reloadHierarchicalSettings(): void {
    // Reset to app defaults
    this.preferences = this.getAppDefaults();

    // Re-apply the cascade
    this.loadHierarchicalSettings();

    this.logConsoleMessage('[CONTEXT] Reloaded hierarchical settings');
  }

  /**
   * Update user preferences and notify components (legacy compatibility)
   */
  public updatePreferences(newPreferences: UserPreferences): void {
    this.preferences = { ...this.preferences, ...newPreferences };
    this.syncToRuntimeEnvironment();
    this.logConsoleMessage('[CONTEXT] Preferences updated:', this.preferences);
    // Note: Caller should explicitly call saveUserGlobalSettings or saveProjectLocalSettings
  }

  /**
   * Get the absolute path for the log directory based on current context and preferences
   */
  public getLogDirectory(): string {
    return path.join(this.currentFolder, this.preferences.logging.logDirectory);
  }

  /**
   * Get the absolute path for the recordings directory based on current context and preferences
   */
  public getRecordingsDirectory(): string {
    return path.join(this.currentFolder, this.preferences.recordings.recordingsDirectory);
  }

  /**
   * Get the absolute path for the screenshot directory based on current context and preferences
   */
  public getScreenshotDirectory(): string {
    return path.join(this.currentFolder, this.preferences.screenshots.screenshotDirectory);
  }

  // ============================================================================
  // PropPlug Management Methods
  // ============================================================================

  /**
   * Get all known PropPlugs from user global settings
   */
  public getKnownPropPlugs(): PropPlugEntry[] {
    try {
      if (fs.existsSync(this.userGlobalSettingsPath)) {
        const data = fs.readFileSync(this.userGlobalSettingsPath, 'utf8');
        const settings = JSON.parse(data);
        return settings.knownPropPlugs || [];
      }
    } catch (error) {
      this.logConsoleMessage(`[PROPPLUG] Error loading known PropPlugs: ${error}`);
    }
    return [];
  }

  /**
   * Get a specific PropPlug by serial number
   */
  public getKnownPropPlug(serialNumber: string): PropPlugEntry | undefined {
    const plugs = this.getKnownPropPlugs();
    return plugs.find(p => p.serialNumber === serialNumber);
  }

  /**
   * Add or update a PropPlug in the master list
   */
  public addOrUpdateKnownPropPlug(entry: PropPlugEntry): void {
    try {
      let settings: any = {};

      // Load existing settings
      if (fs.existsSync(this.userGlobalSettingsPath)) {
        const data = fs.readFileSync(this.userGlobalSettingsPath, 'utf8');
        settings = JSON.parse(data);
      }

      // Ensure knownPropPlugs array exists
      if (!settings.knownPropPlugs) {
        settings.knownPropPlugs = [];
      }

      // Find existing entry or add new one
      const existingIndex = settings.knownPropPlugs.findIndex(
        (p: PropPlugEntry) => p.serialNumber === entry.serialNumber
      );

      if (existingIndex >= 0) {
        // Update existing entry
        settings.knownPropPlugs[existingIndex] = entry;
        this.logConsoleMessage(`[PROPPLUG] Updated PropPlug: ${entry.serialNumber}`);
      } else {
        // Add new entry
        settings.knownPropPlugs.push(entry);
        this.logConsoleMessage(`[PROPPLUG] Added new PropPlug: ${entry.serialNumber}`);
      }

      // Save back to file
      const dir = path.dirname(this.userGlobalSettingsPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.userGlobalSettingsPath, JSON.stringify(settings, null, 2), 'utf8');
    } catch (error) {
      this.logConsoleMessage(`[PROPPLUG] Error saving PropPlug: ${error}`);
    }
  }

  /**
   * Update specific fields of a PropPlug entry
   */
  public updateKnownPropPlug(serialNumber: string, updates: Partial<PropPlugEntry>): void {
    const existing = this.getKnownPropPlug(serialNumber);
    if (existing) {
      const updated: PropPlugEntry = { ...existing, ...updates };
      this.addOrUpdateKnownPropPlug(updated);
    }
  }

  /**
   * Delete a PropPlug from the master list
   */
  public deleteKnownPropPlug(serialNumber: string): void {
    try {
      if (!fs.existsSync(this.userGlobalSettingsPath)) {
        return;
      }

      const data = fs.readFileSync(this.userGlobalSettingsPath, 'utf8');
      const settings = JSON.parse(data);

      if (!settings.knownPropPlugs) {
        return;
      }

      settings.knownPropPlugs = settings.knownPropPlugs.filter(
        (p: PropPlugEntry) => p.serialNumber !== serialNumber
      );

      fs.writeFileSync(this.userGlobalSettingsPath, JSON.stringify(settings, null, 2), 'utf8');
      this.logConsoleMessage(`[PROPPLUG] Deleted PropPlug: ${serialNumber}`);
    } catch (error) {
      this.logConsoleMessage(`[PROPPLUG] Error deleting PropPlug: ${error}`);
    }
  }

  /**
   * Get default control line based on product ID
   */
  public static getDefaultControlLine(productId: number): 'DTR' | 'RTS' {
    // Known PIDs that use DTR
    const dtrProductIds = [
      0x6015, // Parallax PropPlug
      0x6001, // Standard FT232R
      0x6010, // FT2232
      0x6011, // FT4232
      0x6014  // FT232H
    ];

    return dtrProductIds.includes(productId) ? 'DTR' : 'DTR'; // Default to DTR for unknown
  }

  /**
   * Get selected PropPlug serial number from project settings
   */
  public getProjectSelectedPropPlug(): string | undefined {
    try {
      if (fs.existsSync(this.projectLocalSettingsPath)) {
        const data = fs.readFileSync(this.projectLocalSettingsPath, 'utf8');
        const settings = JSON.parse(data);
        return settings.selectedPropPlug;
      }
    } catch (error) {
      this.logConsoleMessage(`[PROPPLUG] Error loading project PropPlug selection: ${error}`);
    }
    return undefined;
  }

  /**
   * Save selected PropPlug serial number to project settings
   */
  public setProjectSelectedPropPlug(serialNumber: string | null): void {
    try {
      let settings: any = {};

      // Load existing project settings
      if (fs.existsSync(this.projectLocalSettingsPath)) {
        const data = fs.readFileSync(this.projectLocalSettingsPath, 'utf8');
        settings = JSON.parse(data);
      }

      if (serialNumber) {
        settings.selectedPropPlug = serialNumber;
      } else {
        delete settings.selectedPropPlug;
      }

      // If no settings left, delete the file
      if (Object.keys(settings).length === 0) {
        if (fs.existsSync(this.projectLocalSettingsPath)) {
          fs.unlinkSync(this.projectLocalSettingsPath);
        }
        return;
      }

      fs.writeFileSync(this.projectLocalSettingsPath, JSON.stringify(settings, null, 2), 'utf8');
      this.logConsoleMessage(`[PROPPLUG] Set project PropPlug: ${serialNumber}`);
    } catch (error) {
      this.logConsoleMessage(`[PROPPLUG] Error saving project PropPlug selection: ${error}`);
    }
  }
}
