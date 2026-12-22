# Architecture Documentation

This document provides detailed architecture and implementation notes for PNut-Term-TS.

## P2 Development Ecosystem

PNut-Term-TS is the third component in a complete P2 multiplatform development environment:

### 1. **Spin2 Extension for VSCode**
- Provides semantic highlighting for Spin2 code
- Integrates with VSCode for P2 development
- Invokes external tools (compiler and terminal)

### 2. **PNut-TS Compiler**
- Complete reimplementation of the Windows PNut compiler
- Translated from x86 assembly and Pascal source code
- Months of collaborative effort between the team and Chip Gracey
- Provides cross-platform P2 compilation

### 3. **PNut-Term-TS (This Tool)**
- Command-line tool invoked by VSCode with parameters
- Combines downloading and debug window display
- Creates timestamped log files for all P2 traffic
- Provides regression testing capabilities through comprehensive logging

## Project History and Motivation

### University of Virginia Connection
The debug system's semantic highlighting was developed while auditing Gavin's mechatronics course at the University of Virginia. The course uses P2 microcontrollers for teaching hardware control with:
- Servo control
- Light and temperature sensors
- Linear actuators
- Sprite-based games

This real-world educational use case drives our requirements:
- Cross-platform support (students can use any OS, not just Windows)
- Recording/playback for classroom demonstrations
- Clear visual debugging for learning hardware concepts
- Robust capture of high-speed data streams

### The Parallax Legacy
- PST (Parallax Serial Terminal) originated in the 1980s for Basic Stamp
- Evolved through P1 (Propeller 1) era
- Now enhanced for P2 (Propeller 2) capabilities
- PNut-Term-TS brings this legacy to modern, cross-platform development

## The Propeller 2: Unique Position in Embedded Systems

### P2 Architecture Overview
The Propeller 2 (P2) is a unique 8-core 32-bit multiprocessor that occupies a distinctive position in the embedded systems landscape:

- **8 Independent Cores (COGs)**: True parallel processing without OS overhead
- **Shared Hub Memory**: 512KB RAM accessible by all cores
- **Smart Pins**: 64 I/O pins with dedicated hardware for complex protocols
- **No Interrupts**: Deterministic timing through dedicated cores
- **180MHz-300MHz Operation**: High-speed signal processing capability

### Bridging Hardware and Software
The P2 stands uniquely between traditional approaches:

**Pure Software (Traditional MCU)**
- Limited by single/dual core constraints
- Requires RTOS for complex timing
- Interrupt-driven, non-deterministic

**P2's Sweet Spot**
- Multiple cores handle real-time tasks independently
- No FPGA needed for many signal processing tasks
- No DSP required for audio/video processing
- Deterministic timing without interrupt complexity

**Pure Hardware (FPGA/ASIC)**
- Complex development cycle
- Expensive tooling
- Fixed functionality

### Real-World P2 Applications
The P2 community is using these capabilities for extraordinary projects:
- **Movie Special Effects**: Real-time motion control and lighting
- **Medical Devices**: Precise sensor fusion and signal processing
- **Scientific Instruments**: High-speed data acquisition and analysis
- **Gaming Systems**: Retro console emulation and arcade machines
- **Industrial Control**: Deterministic motor control and automation

## Development Timeline and Impact

### Traditional Development Timeline
The three-component P2 toolset represents significant development effort:
1. **Spin2 VSCode Extension**: Months of development (completed)
2. **PNut-TS Compiler**: Months of x86/Pascal translation (completed)
3. **PNut-Term-TS**: Originally estimated at months for Pascal port

### Claude-Enhanced Development
With Claude Code assistance, PNut-Term-TS development timeline:
- **Traditional Estimate**: 2-3 months for Pascal to TypeScript port
- **With Claude**: Less than 2 weeks for complete implementation
- **Productivity Gain**: 6-10x development velocity
- **Quality**: Comprehensive test coverage, documentation included

### Why MCP (Model Context Protocol) Was Essential

**The Problem That Led to MCP**:
During initial development, context loss through auto-compaction was "distracting, demeaning, and demoralizing" - destroying detailed planning and task organization. This friction threatened the entire rapid development approach.

**MCP as Survival Mechanism**:
MCP exists as an additional capability beyond TodoWrite specifically to survive auto-compaction events:
- **TodoWrite**: Temporary task management within a session (lost on compaction)
- **MCP Tasks**: Persistent task storage across all sessions (survives compaction)
- **MCP Context**: Key-value storage for rapid state recovery after compaction
- **The Combination**: Enables complex multi-session projects that would be impossible with compaction losses

**The Evolution (One Week Timeline)**:
1. **Day 1-2**: Basic prototype with windows, hitting context loss
2. **Day 3-4**: Built MCP 6.04 for task persistence after Claude suggested MCP investigation
3. **Day 5**: Claude revealed need for context storage ("collection of key-value pairs")
4. **Day 6**: MCP 6.05-6.06 iterations removing friction discovered through usage
5. **Day 7**: Near-complete implementation with debugger and main window

**The Co-Evolution Pattern**:
- Claude reveals friction through usage → User implements solutions
- User provides unconstrained tools → Claude reveals actual needs
- Each iteration enables tackling harder problems
- Friction emerges at progressively finer grain
- 6.04: Basic persistence → 6.05: Human readability → 6.06: Task management → 6.08: Context lifecycle

**The Result**: "The best pair coding experience ever" - true collaboration where human experience guides AI capability, and AI usage patterns reveal tool improvement opportunities. The 480x productivity gains on pattern-based tasks demonstrate the power of this co-evolutionary approach.

### Community Impact (2025)
- **Wednesday Demo**: First public demonstration of complete toolset
- **Community Presentation**: One month later, sharing development approach
- **Future Vision**: Training Claude for Spin2 development
  - Rich, initially correct embedded code generation
  - Complex multiprocessor coordination patterns
  - Signal processing implementations
  - Hardware abstraction libraries

## Project Development Metrics

### Actual Development Statistics
Based on our todo-mcp tracked development:
- **Total Tasks**: 34 completed (100% success rate)
- **Total Estimated Time**: 136+ hours
- **Actual Time**: Significantly less (many 6h estimates completed in minutes)
- **Key Features Implemented**:
  - 10 debug windows with full Pascal parity
  - WindowRouter architecture with <1ms routing
  - Multi-COG debugging support
  - Recording/playback system
  - DTR/RTS hardware control
  - IDE integration mode

### Why These Metrics Matter
For a developer with 40+ years experience and 7 years in process improvement:
- Validates Claude's capability for complex systems work
- Demonstrates feasibility of AI-assisted embedded development
- Provides concrete data for community adoption decisions
- Shows path forward for Spin2 language support in Claude

## Upcoming P2 Community Projects

Following the successful completion of PNut-Term-TS, three major projects will enhance the P2 development ecosystem:

### 1. Spin2 VSCode Extension Enhancement
- **Current State**: Functional syntax highlighter
- **Planned Improvements**: 
  - Enhanced semantic analysis
  - Better error reporting integration
  - Improved IntelliSense support
  - Tighter integration with compiler and debugger

### 2. PNut-TS Compiler Optimization
- **Current State**: Complete, functional compiler
- **Planned Improvements**:
  - Performance optimizations
  - Enhanced error messages
  - Additional P2 instruction support
  - Cross-compilation targets

### 3. PNut-Term-TS Polish (This Project)
- **Current State**: Feature complete with all 10 debug windows
- **Remaining Work**:
  - Flash download support (RAM complete)
  - Performance optimization for extreme data rates
  - Enhanced recording/playback features
  - Community-requested debug window enhancements

These three projects will demonstrate todo-mcp's effectiveness across different development patterns and solidify the workflow before 1.0 release.

## Reference Tools: Understanding the Heritage

PNut-Term-TS combines behaviors from two distinct Parallax tools for Windows:

### 1. Propeller Tool (Two Operating Modes)

#### Mode A: Legacy Mode with PST
- **Two separate applications**: PropellerTool compiles/downloads, then launches PST
- **Parallax Serial Terminal (PST)**: Full bidirectional I/O terminal
- **Debug Output**: ALL output including "Cog" prefixed messages go to PST's blue terminal window
- **Behavior**: Exactly what PNut-Term-TS MainWindow currently does (we patterned after PST)
- **Use Case**: Traditional P1 and early P2 development before debug windows existed

#### Mode B: PNut Mode (without PST)
- **Single application**: PropellerTool handles everything internally
- **Debug Terminal**: Lightweight OUTPUT-ONLY terminal window (not PST)
- **Debug Output**: Receives all P2 debug output when debug statements are used
- **Behavior**: Auto-opens when debug output begins

### 2. PNut (Standalone)
- **Single integrated application**: IDE, compiler, and debug terminal combined
- **Debug Terminal**: Lightweight green-on-black OUTPUT-ONLY terminal window
- **Debug Output**: Routes ALL P2 output to this terminal (not just debug-filtered)
- **Behavior**: Auto-opens when P2 output begins
- **Visual Style**: Green text on black background (high contrast for debugging)

### Key Behavioral Similarities
- **PropellerTool Mode B** and **PNut** both use:
  - Lightweight output-only terminal windows
  - Auto-open on P2 output
  - Route ALL P2 output (including Cog messages) to this terminal
  - Green-on-black color scheme (PNut) for debug visibility

### Key Behavioral Differences
- **PST Mode (PropellerTool Mode A)**: 
  - Full bidirectional I/O
  - Blue terminal window
  - Separate application
  - What PNut-Term-TS currently implements
  
- **PNut Mode (PropellerTool Mode B & PNut)**:
  - Output-only terminal
  - Green-on-black (or similar high contrast)
  - Integrated/lightweight window
  - Missing from PNut-Term-TS

## Menu System Architecture (Platform-Specific By Design)

### Intentional Dual-Menu Design on macOS

The menu system in PNut-Term-TS uses a **deliberately different approach** for each platform, with macOS having a unique dual-menu architecture that may appear redundant but is intentional:

#### Key Design Decision: Always `setMenuBarVisibility(false)`

In both standalone and IDE modes, we set `mainWindow.setMenuBarVisibility(false)`. This is **NOT** a mistake or redundancy - it's intentional:

```typescript
if (!isIdeMode) {
  // Standard mode: Use custom HTML menu bar
  this.mainWindow.setMenuBarVisibility(false);  // Disable Electron's native in-window menu
} else {
  // IDE mode: No menus at all
  this.mainWindow.setMenuBarVisibility(false);  // Disable Electron's native in-window menu
}
```

**Why FALSE in both cases:**
- We **never** want Electron's native in-window menu bar
- We use our **custom HTML menu system** for cross-platform consistency
- This gives us full control over styling, behavior, and user experience

#### Platform-Specific Behavior

**macOS (Standalone Mode):**
- **System Menu Bar** (top of screen): Full native macOS menu created via `Menu.setApplicationMenu()`
  - Contains: PNut-Term-TS (app menu), Edit, Window menus
  - Provides standard macOS keyboard shortcuts and behaviors
  - Users expect this on macOS for consistency with other apps
- **HTML Menu Bar** (in window): Custom menu system with File, Edit, Debug, Tools, Window, Help
  - Provides application-specific functionality
  - Consistent with Windows/Linux experience
  - Primary interaction point for debug operations
- **Result**: Intentional dual-menu system - system menu for macOS conventions, HTML menu for app features

**macOS (IDE Mode):**
- **System Menu Bar**: Still created (minimal - just app essentials)
- **HTML Menu Bar**: Not created
- **Result**: Minimal interface for VSCode integration

**Windows/Linux (Standalone Mode):**
- **System Menu**: None (`Menu.setApplicationMenu(null)`)
- **HTML Menu Bar**: Full custom menu system
- **Native Menu Bar**: Disabled via `setMenuBarVisibility(false)`
- **Result**: Single, consistent HTML menu system

**Windows/Linux (IDE Mode):**
- **System Menu**: None
- **HTML Menu Bar**: Not created
- **Native Menu Bar**: Disabled
- **Result**: No menus at all

#### Why This Architecture?

1. **Cross-Platform Consistency**: The HTML menu looks and behaves identically across all platforms
2. **macOS Convention Compliance**: Mac users expect certain system menu items (Quit, About, Preferences)
3. **Full Control**: HTML/CSS/JS menus can be precisely styled and controlled
4. **No Native Conflicts**: By disabling Electron's native in-window menu, we avoid conflicts
5. **IDE Integration**: Clean integration with VSCode when launched in IDE mode

#### Common Misconception

It may appear that having both a system menu and HTML menu on macOS is redundant, but this is **intentional**:
- The system menu provides macOS-standard operations (Cmd+Q for quit, etc.)
- The HTML menu provides application-specific features with consistent UX
- Some operations may appear in both, giving users choice of interaction style

#### Implementation Note

The `setMenuBarVisibility(false)` call does **NOT** affect the macOS system menu bar (which is always at the top of the screen). It only controls whether there would be an additional native menu bar inside the window itself - which we never want because we use our custom HTML implementation.

### Debug Traffic Architecture

#### Critical Baud Rate Distinction
- **Download Baud Rate**: Used for programming the P2 (typically 2 Mbps)
- **Debug Baud Rate**: SEPARATE rate used for debug statement output
- **Important**: Debug statements ALWAYS use debug baud rate, not download rate

#### Debug Message Structure (CORRECTED)
The P2 sends two distinct message types:

**1. COG Messages** (plain debug output):
- **Format**: `"CogN: [content]"` where N is 0-7
- **Examples**:
  - `"Cog0: Temperature is 72.5"`
  - `"Cog1: Sensor reading complete"`

**2. Backtick Commands** (window commands):
- **Format**: `` `WINDOWTYPE Name parameters`` or `` `Name data``
- **NO COG PREFIX** - sent directly without "CogN:" wrapper
- **Examples**:
  - `` `TERM MyTerm SIZE 80 24``
  - `` `MyTerm 'Hello World'``
  - `` `SCOPE MyScope RANGE 0 100``

**Critical**: Backtick commands are standalone messages, not embedded within COG messages!

#### Routing Logic
The router processes two distinct message types:

**COG Messages** (`"CogN: [content]"`):
1. **Receive**: Message with COG prefix
2. **Log**: Write to debug log file (always)
3. **Route to Debug Logger window**: Display in debug output window
4. **Route to COG window**: If individual COG window registered (optional)

**Backtick Commands** (`` `WINDOWTYPE ...`` or `` `Name ...``):
1. **Receive**: Message starting with backtick (no COG prefix)
2. **Log**: Write to Debug Logger window (always)
3. **Parse Command**: Extract window type/name and parameters
4. **Route/Create**: Create new window or route data to existing window

**Example Flow**:
```
"`TERM MyTerm SIZE 80 24"        → Creates TERM window "MyTerm"
"`MyTerm 'Temperature: '"        → Routes to MyTerm window
"`MyTerm 72.5"                   → Routes to MyTerm window
"Cog0: Debug checkpoint reached" → Debug Logger window only
"`SCOPE Signals"                 → Creates SCOPE window
"Cog1: Sensor data ready"        → Debug Logger window (from COG1)
```

#### Display System Layers

**Layer 1: Debug Logger Window**
- Receives ALL Cog-prefixed messages
- Shows complete debug stream
- Logs everything to files

**Layer 2: Specialized Debug Windows**
- Created dynamically by content commands
- Receive filtered data by CogN + WindowName
- Each Cog can have multiple named windows

### Mutual Exclusion: Two Distinct Paradigms

PNut-Term-TS must handle two **mutually exclusive** operational paradigms:

#### Paradigm 1: PST Terminal Mode
- **Purpose**: Interactive terminal applications
- **Features**: 
  - Cursor positioning (PST/ANSI commands)
  - Blue terminal aesthetic
  - Bidirectional I/O
  - Games, menus, interactive displays
- **Use Cases**: 
  - Terminal-based user interfaces
  - Interactive configuration tools
  - Text-based games
  - Command-line interfaces

#### Paradigm 2: Debug Instrumentation Mode
- **Purpose**: Software-defined test equipment
- **Features**:
  - High-speed logging of all debug output
  - Dynamic debug window creation
  - Multi-core visualization
  - Timestamped capture files
- **Use Cases**:
  - Hardware debugging
  - Sensor monitoring
  - Protocol analysis
  - Performance profiling

#### Why These Are Mutually Exclusive

1. **Conceptual Conflict**: You don't mix cursor-controlled UI with oscilloscopes
2. **Data Rate Mismatch**: Debug floods with data, terminal UI needs controlled output
3. **User Mental Model**: Clear separation between "running an app" vs "debugging hardware"
4. **Screen Real Estate**: Debug windows consume space needed for terminal display
5. **Performance Focus**: Terminal mode prioritizes interaction, debug mode prioritizes capture

### PNut-Term-TS Mode Selection Strategy

**Open Design Question**: How to trigger/detect which mode?

**Potential Triggers** (to be determined):
- Automatic detection (presence of CogN: messages)
- Command-line flag at startup
- User menu selection
- Binary metadata (debug-compiled vs release)
- First message type received

**Visual Mode Indication**:
- PST Mode: Blue terminal (current)
- Debug Mode: Green terminal or separate debug window

**Architecture Decision**: Keep both paradigms but make them mutually exclusive with clear mode indication and switching mechanism

### Implementation Plan for Debug Mode

#### DebugLoggerWindow Class (New)
- **Purpose**: Dedicated output-only terminal for debug messages
- **Visual Style**: Themeable, defaults to green text on black background
- **Features**:
  - No input field (output only)
  - High-speed message buffering
  - Automatic file logging with timestamps
  - Log status bar showing current log filename
  - Auto-opens on first CogN: message
  - Theme support (shares preference system with MainWindow)

**Theme Options**:
- **Green on Black** (default): #00FF00 on #000000
- **Amber on Black**: #FFBF00 on #000000
- Future: Could support all MainWindow themes (PST cyan/ivory, etc.)

**Performance Requirements**:
- Must handle 8 COGs × 2 Mbps = 16 Mbps aggregate data rate
- Buffered writes to prevent UI blocking
- Batch DOM updates (e.g., every 16ms frame)
- Asynchronous file I/O for logging
- Memory-efficient circular buffer for display
- No parsing or processing delays in critical path

**User Settings Integration**:
- Extends existing settings pane used by MainWindow
- Separate theme selection for logger window
- Persisted in user preferences
- Hot-swappable themes (no restart required)

#### Message Routing Implementation
```typescript
// Proposed routing logic in MainWindow
if (message.startsWith('Cog')) {
  // Debug mode triggered
  if (!debugLoggerWindow) {
    debugLoggerWindow = new DebugLoggerWindow();
  }
  
  // Route to debug logger
  debugLoggerWindow.appendMessage(message);
  
  // Parse for embedded backtick commands
  const content = message.substring(5); // After "CogN: "
  if (content.includes('`')) {
    windowRouter.parseDebugCommand(cogId, content);
  }
} else {
  // PST mode - route to blue terminal
  mainWindow.appendToTerminal(message);
}
```

#### Mode Switching Trigger
**Decision**: Automatic detection based on first message type
- If first message contains "CogN:" → Auto-create debug logger window
- Debug logger sits side-by-side with blue terminal
- ALL Cog-prefixed messages route to debug logger (NOT blue terminal)
- Blue terminal remains for non-debug I/O

### Window Placement Management

#### Multi-Monitor Support (Research Required)
- Investigate Electron's `screen` API for multi-monitor detection
- Allow window placement across multiple displays
- Enable monitor preference specification (e.g., "always use Monitor 2")

#### Default Window Positions

**Main Window**:
- Position: Bottom-center of primary display
- Size: Fixed (e.g., 1024x600)
- Always appears first

**Debug Logger Window**:
- Position: Bottom-right, aligned with main window top
- Size: 80 columns × 24 lines (approximately 640×400)
- Auto-opens on first Cog message
- Has close button, no menu bar
- Status bar at bottom showing log filename

#### Auto-Placement Algorithm (Heads-Up Console Pattern)

Windows auto-place in a predictable console arrangement:

```
Order:  [4]     [1]     [5]
        [6]     [2]     [7]
                [3]
        [Main]      [Logger]
```

**Placement Sequence**:
1. **Top-center** - Most dominant/important window
2. **Left-of-center** - Secondary display
3. **Top-right** - Third display  
4. **Top-left** - Fourth display
5. **Right-of-center** (row 2) - Fifth display
6. **Left-of-center** (row 2) - Sixth display
7. **Bottom-center** - Seventh display

**Algorithm Properties**:
- No overlapping windows
- Predictable placement pattern
- Forms visual "console" arrangement
- Respects monitor boundaries
- Adjusts for available screen space

#### Auto-Placement Logging
When windows are auto-placed, inject formatted log entries:
```
[WINDOW] Term_MyDisplay placed at (320, 240) size 800x600
[WINDOW] Scope_Signals placed at (1120, 240) size 512x256
[WINDOW] Logic_Bus placed at (100, 240) size 400x300
```

**Requirements**:
- Use distinctive prefix `[WINDOW]` (not "CogN:")
- Fixed, parseable format for easy copy/paste
- Include window type, name, position (x,y), and size
- Users can copy these values into their debug() POS statements
- Enables reproducible window layouts

#### Message Routing Architecture

**Complete Flow**:
1. **Receive**: `"Cog0: `TERM MyTerm SIZE 80 24"`
2. **Log**: Write to debug logger window AND file
3. **Parse**: Detect window creation command
4. **Create**: Spawn new TERM window named "MyTerm"
5. **Register**: Router remembers Cog0+MyTerm association
6. **Route Updates**: `"Cog0: `MyTerm 'Hello'"` goes to:
   - Debug logger window (always)
   - Log file (always)
   - MyTerm window (for display)

**Special Case: Debugger Windows**
- Named `debugger-0` through `debugger-7` (one per Cog)
- Use binary protocol, not text
- Bidirectional communication (unlike other debug windows)
- Different routing mechanism from text-based debug windows

### Minimal System Architecture Summary

Yes, this represents the minimal complete system:

**Core Components**:
1. **MainWindow** - Blue PST-style terminal for non-debug I/O
2. **DebugLoggerWindow** - Green high-performance logger for ALL debug output
3. **WindowRouter** - Routes messages to appropriate windows
4. **Debug Windows** (10 types) - Specialized visualization windows
5. **Debugger Windows** (8 instances) - Per-COG interactive debugging

**Data Flow**:
1. Serial data arrives at MainWindow
2. Non-Cog messages → Blue terminal
3. Cog messages → Debug logger + routing
4. Window commands → Create/update specific windows
5. All messages → Log files

**This is minimal because**:
- Separates debug from normal I/O (required for both modes)
- Provides high-speed logging (required for P2's data rates)
- Enables software-defined instrumentation (core value proposition)
- Supports multi-core debugging (P2 has 8 cores)
- No redundant components - each serves a specific purpose

## The Revolutionary Power: Software-Defined Instrumentation

### A Complete Test Workbench in Your Source Code

The P2 debug system represents a paradigm shift in embedded development: **software-defined instrumentation**. With just a couple lines of code, developers can spawn an entire electronics test bench directly from their embedded application.

**Traditional Embedded Debugging**:
- Physical oscilloscope ($500-$5000)
- Physical logic analyzer ($200-$2000)
- Physical spectrum analyzer ($1000-$10000)
- Complex probe connections
- Limited channels
- Setup time and expertise required

**P2 Software-Defined Approach**:
```spin2
' Instant oscilloscope tracking sensor voltages
debug(`SCOPE MyScope SIZE 512 256 SAMPLES 1024)
debug(`MyScope sensor1_voltage, sensor2_voltage)

' Instant logic analyzer for protocol debugging
debug(`LOGIC Signals 'CLK' 'DATA' 'CS')
debug(`Signals long_value)

' Instant FFT for audio analysis
debug(`FFT Audio SAMPLES 1024)
debug(`Audio audio_buffer)
```

### The Complete Virtual Workbench

With PNut-Term-TS, developers have access to:
- **Oscilloscope** (`SCOPE): Visualize analog signals, sensor readings, control loops
- **Logic Analyzer** (`LOGIC): Debug digital protocols, timing issues, state machines
- **FFT Analyzer** (`FFT): Frequency analysis for audio, vibration, signal processing
- **XY Scope** (`SCOPE_XY): Phase relationships, Lissajous patterns, vector displays
- **Bitmap Display** (`BITMAP): Custom graphics, image processing, visual debugging
- **Data Plotter** (`PLOT): Time series data, trends, mathematical functions
- **MIDI Visualizer** (`MIDI): Music applications, MIDI protocol debugging
- **Terminal** (`TERM): Formatted text output with colors and positioning

### Multi-Core Visualization

Each of the 8 P2 cores can spawn and control its own set of debug windows:
- Cog 0 might run an oscilloscope monitoring power supply
- Cog 1 could display logic analyzer for SPI communication
- Cog 2 might show FFT of audio processing
- Cog 3 could have a terminal showing state machine status

All running simultaneously, all defined in source code, all captured to timestamped logs.

### Why This Matters

1. **Zero Hardware Cost**: No external test equipment needed
2. **Instant Setup**: Debug windows spawn from code, no physical connections
3. **Unlimited Channels**: Software-defined, not limited by physical probes
4. **Perfect Synchronization**: All debug data time-aligned from same source
5. **Reproducible**: Debug setup is part of source code, travels with project
6. **Remote Debugging**: Capture logs, replay sessions anywhere
7. **Teaching Tool**: Students see real-time visualization of embedded concepts

This is why PNut-Term-TS exists - to make this revolutionary debugging approach available cross-platform, with robust data capture and session recording.

## Why PNut-Term-TS is Essential (Technical Details)

### The P2's Extreme Data Capabilities
The Propeller 2 is an extraordinarily capable microcontroller that can overwhelm traditional terminal tools:

- **64 Smart Pins**: Every I/O pin includes intelligent hardware
  - Can be configured as UART, SPI, I2C, RS-485, ADC, DAC, and more
  - Operates independently without CPU intervention
  - Processor reads/writes bytes, not bits - hardware handles protocols

- **8 COGs (cores)**: Each can run independently
  - Possible to run 8 serial ports simultaneously at 2 Mbps each
  - Total potential throughput: 16 Mbps of serial data
  - Plus additional data from Smart Pin peripherals

- **Streamer Hardware**: Direct memory-to-pin streaming
  - Automated buffer feeding without CPU involvement
  - Enables sustained high-speed data transfer

### The Capture Challenge
Most terminal applications and logging tools cannot handle the P2's data rates:
- Traditional terminals drop data at high speeds
- File systems struggle with continuous high-bandwidth writes
- USB buffers overflow without proper flow control

This is why PNut-Term-TS implements:
- High-performance buffered logging that never blocks
- Efficient recording formats for massive data streams
- WindowRouter that can handle intermixed high-speed data
- Careful separation of logging from UI rendering

## Operating Modes and Use Cases

### Primary Mode: IDE External Tool
PNut-Term-TS operates as an external tool for IDEs:

1. **VSCode Integration** (primary):
   - VSCode compiles code using PNut-TS compiler
   - VSCode invokes PNut-Term-TS as downloader
   - MainWindow opens outside VSCode environment
   - Handles downloading, logging, and debug windows
   - COM port passed as parameter (no selection needed)
   - UI shows only essential controls

2. **Spin Tools IDE Integration** (MacaSoft, France):
   - Used as external tool similar to VSCode
   - Same parameter-based invocation model

### Secondary Mode: Standalone Operation
For regression testing and pre-compiled binaries:

1. **Hardware Regression Testing**:
   - Load pre-compiled binaries directly
   - Test hardware changes (actuators, sensors)
   - Automatic timestamped logging
   - Log naming: `timestamp-binaryname.log`

2. **Automatic Log Management**:
   - New log on every download
   - New log on DTR/RTS reset
   - Continuous regression record
   - First toolchain to make regression logging automatic

3. **UI Adaptation**:
   - Shows COM port selection
   - Shows download baud rate control
   - Shows runtime baud rate control
   - Full menu system enabled

## UI Mode Adaptation

### Mode Detection:
- **IDE Mode**: Triggered by `--ide` command-line parameter
- **Standalone Mode**: Default when `--ide` is absent
- Deterministic and explicit - no guessing required

### VSCode/IDE Mode (Minimal UI):
Invoked with: `pnut-term-ts --ide --device /dev/tty.123456 --file program.binary`
- Hide: COM port selector (provided via CLI)
- Hide: Download baud rate selector
- Hide: Preferences button (use menu)
- Show: DTR/RTS controls and indicators
- Show: TX/RX/DSR/CTS indicators
- Show: Echo checkbox
- Show: Runtime baud rate selector
- Show: Clear and Pause buttons
- Show: Recording controls

### Standalone Mode (Full UI):
Invoked with: `pnut-term-ts` or `pnut-term-ts --file program.binary`
- Show: COM port selector
- Show: Download baud rate selector
- Show: Runtime baud rate selector
- Show: All controls and indicators
- Show: Full menu system
- Show: Device discovery features

## System Architecture

### Overview

PNut-Term-TS is a command-line debug terminal application that communicates with Parallax Propeller2 microcontrollers. It is invoked by VSCode as an external tool and combines:
- File downloading capabilities to P2 RAM/FLASH (mode specified at invocation)
- Serial terminal functionality (PST replacement)
- Comprehensive debug display windows
- Real-time data visualization
- Timestamped logging of all P2 traffic for regression testing

## Two-Tier Pattern Matching Architecture (August 2025)

### Implementation Overview

The core serial data processing has been completely reimplemented using a Two-Tier Pattern Matching architecture based on Pascal study architectural decisions. This replaces the previous peek-based parsing system with a more efficient, single-pass processing pipeline.

### Architecture Components

#### 1. SerialMessageProcessor (Pipeline Integration)
**Location**: `src/classes/shared/serialMessageProcessor.ts`

The central coordinator that integrates all components:
- **SerialReceiver**: Buffer → CircularBuffer conversion (1MB capacity)
- **MessageExtractor**: Two-Tier Pattern Matching with Pascal study decisions
- **MessageRouter**: Terminal FIRST, Debugger SECOND routing philosophy
- **DTRResetManager**: P2 hardware reset synchronization
- **PerformanceMonitor**: Real-time performance instrumentation

**Integration with MainWindow**: Replaces the old `DebuggerMessageParser` with complete Two-Tier processing pipeline.

#### 2. CircularBuffer (Pascal Study Implementation)
**Location**: `src/classes/shared/circularBuffer.ts`

**Key Changes**:
- **Removed all peek operations** (architectural violation in Pascal study)
- **Increased buffer size** from 16KB to 1MB for P2's 2Mbps data rates
- **Save/restore position management** for pattern matching without putbacks
- **Single-pass forward processing** with no backtracking

#### 3. MessageExtractor (Two-Tier Pattern Matching Engine)
**Location**: `src/classes/shared/messageExtractor.ts`

**Two-Tier Classification System**:

**TIER 1 - PATTERN RECOGNITION** (What type of message is this?)
- **VERY DISTINCTIVE**: P2 system initialization
- **DISTINCTIVE**: COG messages, backtick window commands
- **NEEDS CONTEXT**: 80-byte debugger packets (require boundary validation)

**TIER 2 - COMPLETENESS VALIDATION** (Is the message complete and valid?)
- Validate full payload received for binary packets
- Validate COG ID ranges and terminators for text messages  
- Context validation for debugger packets
- Golden sync point handling for P2 system reboots

**Message Type Priority Ordering**:
1. **COG messages** (P2 multi-processor output)
2. **P2 system init** (golden sync points)
3. **Backtick commands** (window management)
4. **80-byte debugger** (requires context validation)
5. **Terminal output** (default route - Terminal FIRST principle)

#### 4. MessageRouter (Confidence-Based Routing)
**Location**: `src/classes/shared/messageRouter.ts`

**Routing Philosophy**: "Terminal FIRST, Debugger SECOND"
- **Terminal output**: Default route for all unrecognized data
- **COG messages**: Individual COG logger windows
- **Debugger packets**: COG debugger windows (created on demand)
- **Invalid patterns**: Debug Logger with warnings (never lost)

**RouteDestination Pattern**: Clean separation between pattern matching and window management:
```typescript
interface RouteDestination {
  name: string;
  handler: (message: ExtractedMessage) => void;
}
```

#### 5. Performance Monitoring
**Location**: `src/classes/shared/performanceMonitor.ts`

Real-time instrumentation across the entire pipeline:
- **Message extraction rates**: Messages/second processing
- **Routing latency**: Pattern recognition to window delivery
- **Buffer utilization**: 1MB buffer usage patterns
- **Queue performance**: Dynamic queue scaling under load
- **Memory allocation**: Garbage collection impact tracking

### Integration Points

#### MainWindow Integration
**File**: `src/classes/mainWindow.ts`

**Key Changes**:
1. **Replaced** `DebuggerMessageParser` with `SerialMessageProcessor`
2. **Updated** serial data flow: `handleSerialRx()` → `serialProcessor.receiveData()`
3. **Connected** Two-Tier results to WindowRouter via RouteDestination callbacks
4. **Updated** DTR/RTS reset handling to use Two-Tier reset management

#### WindowRouter Integration
The existing WindowRouter continues to handle window creation and management, now receiving pre-classified messages from the Two-Tier system instead of raw parsing events.

### Performance Characteristics

#### Buffer Management
- **1MB CircularBuffer**: Handles P2's maximum 2Mbps sustained data rates
- **No peek operations**: Eliminates architectural violations from Pascal study
- **Single-pass processing**: More efficient than previous putback-based system
- **Position save/restore**: Clean pattern matching without data corruption

#### Message Processing
- **Priority-ordered patterns**: Most common patterns (COG) matched first
- **Confidence-based routing**: Reduces misrouting and data loss
- **Batch processing**: Up to 100 messages processed per batch for efficiency
- **Async pipeline**: Non-blocking serial reception with async pattern matching

### Validation Status (August 23, 2025)

#### Fully Working (Ready for Live P2 Testing)
- ✅ **Terminal FIRST routing**: Unknown data safely routes to terminal
- ✅ **Buffer overflow protection**: 1MB capacity with DTR reset synchronization  
- ✅ **Performance monitoring**: Real-time pipeline instrumentation
- ✅ **Window integration**: Complete MainWindow.ts integration
- ✅ **TypeScript compilation**: Clean compilation, no errors

#### Requires Additional Testing
- ⚠️ **Text-based patterns**: COG messages, P2 system init, backtick commands need live P2 validation
- ⚠️ **80-byte debugger packets**: Context boundary validation needs hardware testing
- ⚠️ **Multi-COG scenarios**: Real P2 multi-processor debugging validation

The architecture is **production-ready** for live P2 hardware testing with robust fallback behavior ensuring no data loss.

## PST (Parallax Serial Terminal) Interface Reference

### Historical Context
PST (Parallax Serial Terminal) has a long history in the Parallax ecosystem:
- Originally developed in the 1980s for the Basic Stamp microcontroller
- Updated for Propeller 1 (P1) support when it was released
- Further updated ~7 years later for Propeller 2 (P2) support
- Has been the standard terminal interface for Parallax microcontrollers for decades
- Despite being a Windows application, used "Preferences" (non-Windows naming)

### Original PST Layout
PNut-Term-TS maintains compatibility with the original PST interface while adding modern enhancements:

#### Window Theme
- **Background**: Yellow-tinted window (themes planned for future implementation)
- **Font**: Parallax font throughout
- **Colors**: Configurable themes planned (default PST-style, dark mode, high contrast)

#### Main Window Areas

1. **Data Entry Window** (top section):
   - Single line height, full window width
   - Light yellow background with black text
   - Auto-sends typed characters to P2 immediately (no Enter required)
   - Scrolls horizontally and vertically
   - Used for sending commands to P2

2. **Output Display Window** (main area):
   - Light pale blue background with black text
   - Displays all P2 output
   - ANSI sequence support (from Parallax documentation)
   - Scrolls vertically and horizontally
   - Maintains default size for ANSI compatibility

#### Status Bar Layout (left to right)

**PST Original Controls**:
1. COM Port selection dropdown (OS-specific display)
   - Windows: COM1, COM2, etc.
   - Linux/Mac: Prop plug serial number (6-8 chars)
2. Baud Rate dropdown
3. TX indicator (blue LED blinky)
4. RX indicator (red LED blinky)
5. DTR checkbox
6. RTS checkbox
7. DSR indicator (blinky LED)
8. CTS indicator (blinky LED)
9. Echo On checkbox

**PST Original Buttons**:
1. Preferences - Settings dialog (moving to menu in PNut-Term-TS)
2. Clear - Clear output window (keeping)
3. Pause - Stop receiving data (keeping)
4. Disable - Release USB port (removing - we handle downloads)

### PNut-Term-TS Enhancements

#### Adaptive Interface
- **IDE Mode**: Minimal UI when invoked with `--ide` flag
- **Standalone Mode**: Full UI with all controls visible

#### Enhanced Status Bar
Preserves PST controls while adding:
- Recording indicator and controls
- Log file name and line count
- COG debugger status indicators
- Message throughput metrics

#### Menu System (PST didn't have menus)
Adding standard application menu bar:
- File, Edit, View, Tools, Window, Help
- "Preferences" menu item (maintaining PST naming consistency across all platforms)
- Following platform conventions for immediate familiarity

### Preferences Dialog Design

Based on PST's original Preferences dialog, with adaptations for PNut-Term-TS:

#### Dialog Structure
- Two tabs: "Appearance" and "Function"
- Standard "OK" and "Cancel" buttons at bottom
- "Restore Defaults" button in bottom right of each tab
- Cancel discards all changes, OK applies them

#### Appearance Tab

**Theme Section:**
1. **Theme Management**
   - Theme selector dropdown (shows all themes including custom)
   - [Customize...] button - opens color customization
   - [Delete Theme] button - disabled for built-in themes
   - Theme name field (when customizing)
   - [Save Theme] button (when customizing)

2. **Built-in Themes (cannot be deleted):**
   - **PST Classic**
     - Transmit BG: Light yellow (#FFF8E7)
     - Transmit FG: Black (#000000)
     - Receive BG: Light cyan (#8AB3E9)
     - Receive FG: Black (#000000)
     - Terminal Size: (PST default - TBD)
     - Wrap Width: (PST default cols)
   
   - **ANSI Green**
     - Transmit BG: Dark gray (#2D2D2D)
     - Transmit FG: Lime green (#00FF00)
     - Receive BG: Black (#000000)
     - Receive FG: Lime green (#00FF00)
     - Terminal Size: 80x24
     - Wrap Width: 80 columns
   
   - **ANSI Amber**
     - Transmit BG: Dark brown (#1A1400)
     - Transmit FG: Amber (#FFB000)
     - Receive BG: Black (#000000)
     - Receive FG: Amber (#FFB000)
     - Terminal Size: 80x24
     - Wrap Width: 80 columns

3. **Custom Theme Creation:**
   - Start from any existing theme (built-in or custom)
   - Modify individual colors via color pickers
   - Set terminal dimensions (width x height)
   - Set wrap width in columns
   - Save with new name
   - Custom themes can be deleted

**Theme Editor Fields:**
- Name: [_______________]
- Transmit BG: [color] [Choose...]
- Transmit FG: [color] [Choose...]
- Receive BG: [color] [Choose...]
- Receive FG: [color] [Choose...]
- Terminal Width: [80] columns
- Terminal Height: [24] rows
- Default Wrap: [80] columns

**Size and Display Section:**
   
5. **Font Size**
   - Default: 8 point
   - Dropdown with sizes: 6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36
   
6. **Wrap Text To**
   - Dropdown: "Pane" or "Page"
   - Controls text wrapping behavior
   
7. **Page Width (characters)**
   - Default: 32
   - Editable text field
   - Defines page width when wrap mode is "Page"
   
8. **Max Buffer Size (lines)**
   - Default: 1024
   - Dropdown with powers of 2: 256, 512, 1024, 2048, 4096, 8192
   - Controls scrollback buffer size
   
9. **Tab Size**
   - Default: 8
   - Editable field or spinner (range: 3-16)
   - Controls tab character width

**Notes:**
- PST had "Blink enable button when terminal is disabled" - removing as we don't have disable button
- Using Electron's native color picker for color selection
- Colors already defined in mainWindow.ts match PST defaults

#### Function Tab

**Two-column layout with two main sections:**

**1. Treat ASCII Control Characters As:**
Two columns of checkboxes (all enabled by default):

**Left Column:**
- [ ] 0 (NULL) - Clear screen
- [ ] 1 - Home cursor
- [ ] 2 - Position cursor (X,Y)
- [ ] 3 - Move cursor left
- [ ] 4 - Move cursor right
- [ ] 5 - Move cursor up
- [ ] 6 - Move cursor down
- [ ] 7 - Beep speaker
- [ ] 8 - Backspace
- [ ] 9 - Tab
- [ ] 10 - Line feed
- [ ] 11 - Clear to end of line

**Right Column:**
- [ ] 12 - Clear lines below
- [ ] 13 - New line (CR)
- [ ] 14 - Position cursor X
- [ ] 15 - Position cursor Y
- [ ] 16 - Clear screen (same as 0)

**2. Serial Port Selection:**
- "Serial ports appear according to port search preferences" [Edit Ports...] button
- [ ] Automatically close port when application is inactive (checkbox, default checked)
- [ ] Wait for busy port up to [10] seconds when re-enabling (checkbox + editable field, default checked)

**Bottom:**
- [Restore Defaults] button (bottom right)
- [OK] [Cancel] buttons

**Notes:**
- All ASCII control character checkboxes default to checked (enabled)
- These map to ANSI/ASCII control sequences for terminal emulation
- Port selection behavior may need adaptation for our use case

### Edit Ports Dialog

Accessed via [Edit Ports...] button in Function tab:

**Fixed Text:**
"The computer's available serial ports are updated automatically and will be listed in the order shown. (Ports excluded from the search appear in italics.)"

**Port List:**
- Scrollable list (2-3 lines visible by default)
- Initially empty - populated with discovered ports
- Shows all FTDI-based devices (Prop Plugs and clones)
- Excluded ports shown in italics
- Supports both genuine Parallax Prop Plugs and FTDI clones

**Port Management:**
- **Reorder**: Click and drag ports up/down to change search priority
- **Include/Exclude**: Double-click to toggle (or right-click menu)
  - Included ports: Normal text
  - Excluded ports: Italic text
- **Note**: Some FTDI clones use RTS instead of DTR for reset

**Buttons:**
- [Restore Defaults] - Clears all exclusions, resets to auto-detected order
- [Accept] - Saves changes
- [Cancel] - Discards changes

**Purpose:**
- Control which ports are scanned and in what order
- Exclude ports that shouldn't be used (other FTDI devices)
- Prioritize commonly used ports for faster connection

### Core Components

#### 1. Application Entry Point
**File**: `src/pnut-term-ts.ts`
- CLI interface using Commander.js
- Handles command-line argument parsing
- Creates and manages the application context
- Initializes main window

#### 2. Window Management System
**Primary Controller**: `src/classes/mainWindow.ts`
- Manages Electron BrowserWindow instances
- Factory pattern for creating debug windows
- Inter-window communication
- Application lifecycle management
- Minimal UI controls (DTR toggle, download to RAM/Flash)
- Houses the singleton WindowRouter for all message routing

**WindowRouter** (singleton within MainWindow):
- Centralized routing for all window types
- Dual protocol support (binary for debugger, text for DEBUG commands)
- Built-in recording/playback for regression testing
- Performance-critical: <1ms routing overhead
- Never blocks on logging operations

#### 3. Debug Window Architecture
**Base Class**: `src/classes/debugWindowBase.ts`

All debug windows extend this base class and must implement:
```typescript
abstract closeDebugWindow(): void;
abstract updateContent(lineParts: string[]): void;
```

**Implemented Windows**:
- `DebugTermWindow` - Terminal emulation with ANSI support
- `DebugLogicWindow` - Logic analyzer with trigger support
- `DebugScopeWindow` - Oscilloscope with trigger support
- `DebugScopeXYWindow` - XY oscilloscope with persistence modes
- `DebugPlotWindow` - 2D plotting with layers and sprites
- `DebugBitmapWindow` - Bitmap display with trace patterns
- `DebugMidiWindow` - MIDI visualization with piano keyboard
- `DebugFFTWindow` - FFT spectrum analyzer with line/bar/dot modes
- `DebugDebuggerWindow` - Full P2 interactive debugger with multi-COG support

#### 4. Hardware Communication Layer
**USB Serial**: `src/utils/usb.serial.ts`
- SerialPort library wrapper
- Device enumeration and selection
- Async data streaming
- Error handling and recovery

- One reset helper, `resetWhileReadIdle()`, quiets the port, pulses the reset line and brings the
  reader back. The P2 download and the P1 load both use it
- One accessor, `resetLine`, decides DTR or RTS for every reset (`DTR-RTS-CONTROL-LINES.md`)
- One receive handler. While a P1 load runs it hands every received byte to the loader, so loader
  traffic never reaches the log or terminal

**Downloader**: `src/classes/downloader.ts`
- P2 binary file downloading, to RAM and FLASH
- Reads which chip an image is for and branches to the P1 load before any P2 step
- Protocol implementation
- Progress tracking

**Propeller 1 load**: a P1 has download and terminal support only. The debug windows and the
debugger need a P2.
- `src/utils/p1Image.ts` recognises a P1 image from its header, never from its name, and refuses a
  damaged or unsuitable one with a reason. The CLI, headless and GUI paths all use it
- `src/utils/p1Loader.ts` holds the wire format: the connect sequence and the encoding of longs
- `src/utils/p1Exchange.ts` holds the conversation with the boot ROM: connect, version, image, then
  the RAM, EEPROM programming and EEPROM verify verdicts, each with its own time limit
- `UsbSerial.downloadP1()` owns the whole exchange inside the serial process, where the timing is
  safe. It loads at 115200, changes to the run rate, and then delivers the program's output from
  its first byte. A failed load puts the port back at its earlier rate
- The GUI keeps the P1's rate in its own field, so preferences and the next P2 download use the
  normal one. During a load it refuses typing, resets, other downloads and a change of device

#### 5. Shared Components (`src/classes/shared/`)

**Data Processing**:
- `PackedDataProcessor` - Handles 13 packed data modes
- `Spin2NumericParser` - Parses all Spin2 numeric formats (`$hex`, `%bin`, `%%`, underscores)
- `DisplaySpecParser` - Parses display specifications; owns the centralized directive-parsing
  foundation: `clampInt` (numeric → clamp, never-reject) and `parseKeyColor` (directive-name
  color), see `WINDOW-PARSING-PARITY.md`
- `TriggerProcessor` - Evaluates trigger conditions

**Rendering Support**:
- `CanvasRenderer` - HTML5 Canvas operations
- `LayerManager` - Bitmap layer management
- `SpriteManager` - Sprite transformations
- `ColorTranslator` - Color mode conversions

**Input Handling**:
- `InputForwarder` - Keyboard/mouse event forwarding
- `debugInputConstants` - PC_KEY/PC_MOUSE definitions

### Debug-display directive parsing & input model (9-window parity)

The nine Pascal-drawn debug display windows share several cross-cutting behaviors. The
9-window parity sprint (build 0.9.27) aligned directive *coverage* and rendering to PNut v55;
the Window Parsing Foundation Parity sprint (build 0.9.47) aligned *parsing robustness*
(numeric formats, clamp bounds, centralized color, accept/reject) to `DebugDisplayUnit.pas`.
The authoritative parsing target is `DOCs/project-specific/WINDOW-PARSING-PARITY.md` (per-window
bounds×defaults table, the two-color-path distinction, the never-reject policy); the directive
coverage reference is `DOCs/pascal-REF/DEBUG-WINDOW-DIRECTIVE-MATRIX.md` (§4 input model, §8 TS parity).

- **Never reject — always clamp/skip and create (OQ-1, strict functional parity).** Pascal's
  `*_Configure` is a `while NextKey do case … of` loop that clamps (`Within`/`KeyValWithin`) or
  ignores a bad parameter and continues with the next directive; it **never rejects the window**,
  and the dispatcher creates it for any valid display-type id (0–8). The TS create-parsers match
  exactly: there are no abort/early-return-on-bad-param paths (issue-class C4 retired). A bad value
  clamps or leaves the default unchanged; a single bad parameter must never drop the directives
  that follow it. The parser's boolean return means only "parseable declaration of a valid display
  type," not "all params good." `BAD DISPLAY: Received: …` logging is a non-gating diagnostic.

- **Centralized parsing foundation.** Every directive numeric routes through
  `DisplaySpecParser.clampInt(...)` (parse via `Spin2NumericParser` → honors `$hex`/`%bin`/`%%`/
  underscore literals, then clamp `Within`), and every directive-name color routes through
  `DisplaySpecParser.parseKeyColor(...)` (RGBI8X name `[brightness &15]`, or numeric/`$hex`/
  `#rrggbb`; returns `null` for a non-color token, leaving it for the outer loop — Pascal `Dec(ptr)`).
  No raw `Number()`/`parseInt()` survives for a directive parameter. This is distinct from the
  **pixel color-MODE** path (`KeyColorMode` → `ColorTranslator`), which decodes a pixel stream and
  is *not* a KeyColor site — the two color mechanisms must not be conflated. See
  `WINDOW-PARSING-PARITY.md` §2–§3.

- **`PC_MOUSE` two-value wire model.** There are *two* distinct mouse coordinate systems and they
  intentionally disagree: the **on-screen readout** (Pascal `FormMouseMove`, shown to the user)
  and the **`PC_MOUSE` wire value** sent back to the P2 (`SendMousePos`). For LOGIC, SCOPE,
  SCOPE_XY, and FFT the wire value is the **raw canvas pixel** (no data-space transform), while
  PLOT/SPECTRO/BITMAP apply the window's coordinate transform (including the per-window Y-invert
  rules). Implementations must send the wire value from the window's transform, not the readout.
  `PC_KEY` is uniform across all windows (`SendKeyPress`).

## Debugger Window Architecture

### Overview
The P2 Debugger Window provides comprehensive debugging capabilities for all 8 COGs (cores) of the Propeller 2 microcontroller. It implements a full interactive debugger with Pascal parity, matching the original PNut debugger.

**Status (ssdbg-parity sprint, v0.9.26): parity-complete, hardware-test-ready.**
Pascal parity was re-verified against the live renderer bundle — full PASM2
disassembler, REG/LUT/hub heat maps with graded decay, disassembly SKIP
strikethrough, and the complete keyboard + mouse interaction set. One minor open
item remains: hub-heatmap click navigation (see `TECHNICAL-DEBT.md` and
`SingleStep-Debugger-Operation-Guide-and-Audit.md` Part B).

### Architecture: the live renderer bundle

The debugger is implemented entirely renderer-side in
`src/classes/debugger/renderer/`, driven by a thin typed-IPC serial bridge in
`src/classes/debugDebuggerWin.ts` (main process). The earlier main-process
implementation (`src/classes/shared/debugger*`: `DebuggerProtocol`,
`DebuggerDataManager`, the old `DebuggerRenderer`/`DebuggerInteraction`,
`Disassembler`, `MultiCogManager`, `AdvancedDebuggerFeatures`) was confirmed dead
and **deleted** in the sprint (§1/§2); the bundle is the single source of truth.

### Key Components (bundle)

**State & control**:
- `DebuggerState` - per-COG single source of truth the renderer paints
- `DebuggerController` - Phase 1→2 exchange, heat decay (REG/LUT/hub), watch lists, COGBRK
- `DebuggerPhase3` - Phase 3 byte-stream parser (COG/LUT blocks, hub sub-block checksums, pointer windows, smart-pin RQPIN)

**Render & input**:
- `DebuggerRenderer` - 123×77 character grid: 22 panels, REG/LUT/hub heat maps, disassembly + SKIP strikethrough
- `pasm2Disassembler` - full PASM2 decoder (mask/match, 347 mnemonics, from authoritative p2kb encodings)
- `DebuggerInteraction` - keyboard + mouse (clicks, wheel, hover hints) with Pascal parity

**Multi-COG**:
- One `DebugDebuggerWindow` (+ bundle instance) per COG id 0–7, cascaded
- Async COGBRK coordination via the `onCogBrkRequest` IPC callback (a halted cog can force another into the debugger)

**Heat maps & features**:
- REG/LUT/hub heat-map visualization with decay rate of 2 (Pascal `HitDecayRate`); hub now graded per 128-byte sub-block
- Smart-pin monitoring for all 64 P2 I/O pins; HUB memory viewer; 8-level call-stack; event/interrupt monitoring

### Dual Protocol Architecture

The debugger uniquely supports two simultaneous protocols:

1. **Binary Protocol** (Debugger-specific):
   - 456-byte Phase-1 break packets per COG (see the authoritative protocol
     section below for the full Phase-1/2/3 layout and the per-cog demux model)
   - Phase-1 structure:
     - Status block: 80 bytes (20 longs)
       - First long: COG number (little-endian; carries status flag bits on
         non-first breaks, e.g. byte 3 = 0x80)
       - Remaining 19 longs: break status, stack, PC, FPTR/PTRA/PTRB, freq, cond
     - CRC block: 128 bytes (64 16-bit words) for COG/LUT memory verification
     - Hub checksums: 248 bytes (124 16-bit words) for HUB memory tracking
   - All multi-byte values are little-endian
   - Serial format: 8-N-1 at configured baud rate
   - TX pin must stay high when idle (for clean packet boundaries)
   - Routed by COG ID to specific debugger windows

2. **Text Protocol** (DEBUG commands):
   - Standard DEBUG window commands
   - ASCII messages in format: "CogN  [content]\r\n"
   - Coexists with binary protocol
   - WindowRouter handles discrimination

### Memory Management

**Efficient Caching Strategy**:
- COG: 64 blocks of 16 longs each
- LUT: 64 blocks of 16 longs each
- HUB: 124 blocks of 4KB with 128-byte sub-blocks
- Checksum-based change detection minimizes data transfer
- Fresh state on window open (no persistence between sessions)

### Performance Optimizations

- **Dirty Rectangle Rendering**: Only redraws changed regions
- **<1ms Routing**: WindowRouter ensures minimal latency
- **Heat Map Decay**: Efficient memory access pattern visualization
- **30+ FPS Updates**: Smooth scrolling and interaction

## Data Flow Architecture

### Serial Data Pipeline

```
P2 Device → USB Serial → Downloader → WindowRouter → Debug Windows
                ↓                          ↓
           File Watcher              Timestamped Log
           (Auto re-download)        (Regression Testing)
```

### When the GUI Releases Received Text

`ExtractionCore` (`src/classes/shared/extractionCore.ts`), run by the extraction worker, cuts the
received bytes into messages. A message normally ends at its line ending or, for debugger packets, at
its known size. Plain terminal text is also released without a line ending, so that a prompt is seen:

- After 50 ms without new data, the unfinished text goes out as terminal output. The rest of its line
  follows as another message, and a backtick in it does not start a display command.
- A display command, a `CogN` line and a debugger packet are only usable whole, so they are held. So are
  blanks after a `CogN` line. `C` or `Co`, or the first one to three bytes of what could be a packet, are
  held for 500 ms, then taken as text (in a debug session, packet bytes are held until the rest comes).
- A cursor command is never separated from its parameters. An unfinished UTF-8 character is held for 500 ms.

So terminal output can arrive in parts of a line, and its consumers join them: the terminal writes at
its cursor, `LoggerWindow.addTerminalText()` continues the open line in the window and the file (text
with bytes above 127 is logged as a hex dump instead, on lines of its own), and
`WindowRouter.checkTerminalEndMarker()` keeps the end of the unfinished line, so that a marker phrase
cut in two is still found.

### GUI Shutdown Order

There is one shutdown (`gracefulShutdown()`) and one drain (`drainPendingData()`) in
`mainWindow.ts`. A later caller waits for the one already running. In order:

1. Only when the program ended the run (an end marker or `DEBUG_END_SESSION`): go on receiving until
   the line has been quiet for 50 ms, 500 ms at most, and then until the extraction worker has
   handed over all it holds. The two together take 1 second at most. If that was not enough, the
   log says output may be missing. The limits are in `src/utils/tailCapture.ts`, shared with headless.
2. Stop receiving. Complete window SAVEs, recordings and the log.
3. Close the windows and the serial port, wait for the log file to close, and exit with the code
   already decided.

Ctrl-C, SIGTERM, a fatal display error and Quit all come this way, and end the wait in step 1 early.
A timer forces the exit with code 125 after 16 seconds. Closing the window goes through
`window-all-closed` instead: the same drain, then close, with its own timer of 15 seconds.

### Logging System Architecture

**Performance Requirements**:
- Logging must NEVER block window operations
- All P2 traffic logged with timestamps
- Parse errors preserved for debugging
- Buffered writes for efficiency

**Automatic Log Management**:
- New log file created on:
  - Every download operation
  - Every DTR/RTS reset
  - Manual "New Log" command
- Log naming convention: `YYYY-MM-DD-HHMMSS-binaryname.log`
  - Timestamp prefix for chronological ordering
  - Binary name suffix for context (without .binary extension)
  - Example: `2025-01-15-143022-myprogram.log`

**Log Files**:
- Location: Timestamped files in workspace
- Format: Raw P2 traffic with timestamps
- Usage: Regression testing, error analysis
- Parse errors: Logged with context for debugging
- First toolchain to provide automatic regression logging

### P2 Single-Step Debugger Protocol (authoritative, from the Parallax sources)

Sizes here are derived from the debugger kernel itself — `Spin2_debugger.spin2`
`bp_handler` (what the P2 sends/reads) and `DebuggerUnit.pas` `Breakpoint` (what
the host reads/sends). The kernel is fixed Parallax Spin2 code, identical
regardless of which compiler (pnut-ts or PNut) built the user program — **there
is no 416/104 variant; a prior "pnut-ts sends 104 words" note was wrong.**

Each breakpoint is a three-message exchange, per debugging cog:

- **Phase-1 (P2 → host), 456 bytes** — the cog's status snapshot:
  - 20 status longs (80 B): `cogn, brkcz, brkc, brkz, cth2, ctl2, stk0..7, iret, fptr, ptra, ptrb, freq, cond`
  - 64 register/LUT CRC words (128 B) — one per 16-register block, 1024 regs
  - **124** hub checksum words (248 B) — one per 4 KB block over `$00000..$7BFFF`
    (`HubBlocks = $7C000/$1000 = 124`; the top 16 KB is the debugger ROM)
- **Phase-2 (host → P2), 52 bytes** — the request, built from what changed:
  - 8-byte cog/LUT changed-block bitmap (64 bits) + 16-byte hub changed-block
    bitmap (128 bits, only 124 used) + 5 read-window longs (disassembly, FPTR,
    PTRA, PTRB, hub viewer) + COGBRK long + STALL/BRK command long
- **Phase-3 (P2 → host), self-describing length** — the requested data:
  - `popcount(cog mask)·64` (changed register blocks, 16 longs each)
  - `+ popcount(hub mask)·64` (changed hub blocks, 32 sub-block checksum words each)
  - `+ (hubCode ? 64 : 0)` disassembly + `3·14` pointer windows `+ 128` hub viewer
    (= 170 or 234 fixed)
  - `+ 8` smart-pin mask bytes `+ 4·Σ(set bits)` smart-pin RQPIN longs

**Per-cog demux model (multi-cog, 0.9.89).** The break wire is dedicated to the
debugger; more than one cog can be single-stepping, each with its own window. The
routing is split so that all stateful framing stays in the extraction worker and
the Electron main loop remains a pure router (preserving the 2 Mbaud
responsiveness win from the serial offload):

- **Worker per-cog demux (`ExtractionCore`) — the Pascal `ChrIn` analog.** One
  place reads the cog id at each break boundary and routes. In `awaitingPhase1`
  the worker runs the normal text/DB/Phase-1 detection; on a Phase-1 for cog *N*
  it emits `DEBUGGERn_416BYTE` (which creates cog *N*'s window on first sight) and
  transitions to `awaitingPhase3{cogId:N}`. In `awaitingPhase3` every byte is that
  cog's raw Phase-3 (see the atomicity guarantee below) — the worker delimits the
  break exactly (fixed size + self-describing smart-pin tail), emits it as
  `DEBUGGERn_PHASE3` (chunked to a pool slot), then returns to `awaitingPhase1`
  for the next cog's Phase-1. Mirrors `DebugUnit.pas` `ChrIn` (`:177-194`), the
  central per-byte cog-id dispatch. A per-cog watchdog aborts a stalled Phase-3
  and resyncs. Debugger frames are never copied to the message-log wiretap.
- **Per-cog renderer controllers — the Pascal `DebuggerForm[]` analog.** `main`
  creates one `DebugDebuggerWindow` per cog (`debugger-${cogId}`), each owning an
  independent `DebuggerController`/`DebuggerState`; `WindowRouter` routes each
  cog's `DEBUGGERn_*` frames to its own window. A COGBRK requested in one window is
  broadcast to every open debugger; a DTR/RTS reset resets every window **and**
  returns the worker's per-cog demux to `awaitingPhase1` for all cogs.
- **Per-break Phase-3 size hint (renderer → main → worker).** The worker cannot
  size Phase-3 alone: its length includes an optional 64-byte disassembly read
  that depends on the renderer-only `disMode` (cog/hub/PC display state). So when a
  cog's `DebuggerController` builds Phase-2 it emits `{phase3Size, cogId, size}`
  (the exact FIXED byte count, excluding the self-describing smart-pin tail); main
  relays it verbatim to the worker (`signalDebuggerPhase3Size`), which uses it to
  delimit that break. The hint has no hardware round-trip, so it always beats the
  P2's Phase-3 bytes.

**Atomicity guarantee the demux relies on.** The Spin2 kernel serializes every
break behind `lock[15]` (`.wait locktry #15` before debug entry → own the tx/rx
pins + save buffer; `lockrel #15` after), so two cogs are **never** mid-exchange
on the wire — each cog's Phase-1→Phase-3 arrives as one atomic, contiguous run,
never byte-interleaved with another cog's. That is exactly what lets the worker
treat "every byte until the delimiter" as the current cog's Phase-3 and then
re-read the cog id from the next Phase-1. (This corrects the v0.9.80 write-up,
which described a single-owner one-cog-at-a-time pass-through; single-step is
multi-cog, and the per-cog demux is the faithful port of the Pascal design.)

### Debug Command Processing

1. **Raw Data Reception**:
   - Binary data arrives via USB serial
   - Downloader routes to appropriate handler

2. **Command Parsing**:
   - Debug strings parsed by window-specific parsers
   - Commands extracted with parameters
   - Numeric values parsed via Spin2NumericParser

3. **Data Processing**:
   - Packed data unpacked if needed
   - Values validated and transformed
   - State updated in window instance

4. **Rendering**:
   - Canvas operations queued
   - Double buffering for complex windows
   - Real-time updates for streaming data

## Event System

### EventEmitter Pattern
- USB serial events
- Window lifecycle events
- Debug command events
- User input events

### Key Event Flows

**Download Complete**:
```
Downloader.downloadComplete → MainWindow.switchToTerminal → DebugTermWindow.activate
```

**Debug Command Received**:
```
SerialData → Downloader.parseDebugString → Window.updateContent → Canvas.render
```

**Main Window Data Entry** (User Text Input):
```
1. User types in dataEntry field and presses Enter (Renderer Process)
   → keydown event handler appends '\r' (carriage return)
   → ipcRenderer.send('send-serial-data', data)
   → Logs to browser console: "[TERMINAL] Sent to P2: <data>"
   → Clears input field

2. IPC Handler receives message (Main Process)
   → ipcMain.on('send-serial-data') triggered
   → Logs to main console: "[TERMINAL INPUT] Sending to P2: <data>"
   → Logs to Debug Logger window: "[TX] <data with <cr> notation>"
   → Calls sendSerialData(data)

3. Serial Transmission (Main Process)
   → _serialPort.write(data) - actual transmission to P2
   → Stores chars in recentTransmitBuffer (for echo filtering if enabled)
   → Blinks blue TX LED in UI (every 50 chars)

4. Activity Indicators
   → TX LED flashes blue for 100ms
   → Visual confirmation of transmission
```

**Critical Electron Security Note**:
- Event handlers MUST be attached in initial HTML `<script>` tags using `require('electron')`
- Handlers attached via `executeJavaScript()` CANNOT access `require()` due to Electron v5.0+ security restrictions
- Initial HTML scripts run with `nodeIntegration: true` and can require modules
- Later injected scripts cannot access Node.js APIs even with `contextIsolation: false`
- Pattern: Attach all IPC handlers in `initializeHandlers()` function within initial HTML

**User Input** (Debug Windows):
```
DOM Event → InputForwarder.queue → SerialPort.write → P2 Device
```

## Memory Management

### Window Lifecycle
- Windows created on-demand from debug commands
- Persist until explicitly closed
- Resources cleaned up in `closeDebugWindow()`
- No state persistence between sessions

### Canvas Management
- Main canvas for display
- OffscreenCanvas for complex rendering
- Double buffering prevents flicker
- Memory limits for bitmap storage

## Performance Optimizations

### Real-time Data Handling
- Efficient packed data processing
- Streaming updates without blocking
- Batched canvas operations
- Debounced input events

### Resource Management
- Lazy window creation
- Canvas size limits
- Bitmap memory pooling
- Serial buffer management

## Security Considerations

### File System Access
- Limited to workspace and downloads
- No execution of downloaded code
- Path validation for file operations

### Serial Communication
- No remote access capability
- Local USB devices only
- User permission required

## Baud Rate Configuration

There are two rates, set separately:

| Rate | P2 | P1 |
|---|---|---|
| Download | `--downloadbaud`, then the Download Baud Rate preference, then 2000000 | always 115200 |
| Serial (program output and typing) | `--baud`, then the binary's own rate, then preferences, then 2000000 | `--baud`, then 115200 |

Headless does not read the preferences. Without `--downloadbaud` it loads a P2 at the rate the port
is on, or at 2000000 when the loader cannot hear that rate.

## Command-Line Interface

`CommandLine.md` holds the options, captured from `--help`. The command line is checked as a whole
in `src/pnut-term-ts.ts` before any USB work.

## Extension Points

### Adding New Window Types
1. Extend `DebugWindowBase`
2. Implement required methods
3. Register in window factory
4. Add to debug display types

### Custom Data Processors
1. Create processor in shared/
2. Integrate with window class
3. Add unit tests
4. Update documentation

### Protocol Extensions


## Packaging and Distribution Architecture

### Overview
PNut-Term-TS uses a hybrid CLI/GUI architecture that requires careful packaging to support cross-platform distribution while maintaining native module support (particularly serialport).

### Application Startup Flow
```
1. CLI Entry Point (src/pnut-term-ts.ts)
   ↓ Parse command-line arguments
   ↓ Detect serial ports
   ↓ Validate options
   
2. Mode Detection
   ├─→ CLI-only mode (--help, --version, -n)
   │   └─→ Execute and exit
   │
   └─→ GUI mode (normal operation)
       ↓ Check for Electron availability
       ↓ app.whenReady()
       ↓ Create MainWindow
       ↓ Initialize debug windows
       └─→ Window placement system activates
```

### Packaging Approaches Evaluated

#### 1. Node.js SEA (Single Executable Applications) ❌
**Attempted**: Native Node.js SEA support (v19+ experimental, v21+ stable)
**Result**: Failed - Cannot handle external native modules
**Issues**:
- SEA can only bundle JavaScript code
- Native modules like serialport require .node binaries
- External dependencies not supported
- "Killed: 9" errors on macOS when attempting to load native modules

#### 2. Traditional Node.js Package ✅ (Partial)
**Approach**: Shell script launcher + bundled JavaScript
**Result**: Works for CLI mode only
**Limitations**:
- Requires system Node.js installation
- No Electron GUI support
- Cannot create debug windows (Task #89 requirement)

#### 3. Electron Application ✅ (Recommended)
**Approach**: Full Electron app with bundled Node.js runtime
**Result**: Complete success for all features
**Benefits**:
- Bundles Node.js runtime (no external dependencies)
- Native module support through Electron's build system
- Full GUI window management
- Cross-platform compatibility
- Professional .app bundle on macOS

### Platform-Specific Build Requirements

#### macOS
- **Build Location**: Must build on macOS (not Linux container)
- **Tools Required**: electron-builder, codesign
- **Output**: .app bundle, optionally DMG installer
- **Code Signing**: Developer ID recommended for distribution
```bash
npm run packageMac                    # Build Electron app
codesign --sign "Developer ID" *.app  # Sign for Gatekeeper
hdiutil create *.dmg                  # Create installer
```

#### Linux
- **Build Location**: Can build on any platform
- **Output**: AppImage, .deb, or .tar.gz
- **Native Modules**: Automatically handled by electron-builder

#### Windows
- **Build Location**: Best built on Windows
- **Output**: .exe installer or portable
- **Code Signing**: Authenticode certificate for SmartScreen

### Native Module Handling

The serialport module requires special handling:
1. **Prebuilds**: Platform-specific binaries in `prebuilds/`
2. **Electron Rebuild**: Must rebuild for Electron's Node.js version
3. **ASAR Unpacking**: Native modules excluded from ASAR archive

Configuration in `electron.builder.json`:
```json
{
  "asarUnpack": ["**\\*.{node,dll}"],
  "files": ["prebuilds/**/*"]
}
```

### Distribution Strategy

#### Development/Testing
```
Container (Linux) → Build TypeScript → Transfer to macOS → Package Electron → Test
```

#### Production Release
1. Build on target platform (macOS for .app, Windows for .exe)
2. Code sign with platform certificates
3. Create installer (DMG, MSI, etc.)
4. Distribute via GitHub releases or direct download

### Key Learnings

1. **Electron is Required**: Debug windows need Electron's window management
2. **Platform-Native Builds**: Must build on target OS for best results
3. **Native Modules Complexity**: Serialport adds significant packaging challenges
4. **SEA Limitations**: Node.js SEA not ready for production apps with native deps
5. **Dual-Mount Development**: Container development with macOS signing works well

### Future Improvements

1. **GitHub Actions**: Automate builds for all platforms
2. **Auto-Update**: Implement electron-updater for seamless updates
3. **Notarization**: Add Apple notarization for macOS Catalina+
4. **Snap/Flatpak**: Linux universal packages
5. **Homebrew Formula**: Easy macOS installation via brew

This packaging architecture ensures PNut-Term-TS can be distributed professionally across all platforms while maintaining full functionality including the critical debug window system.

---

## Implementation Status (August 23, 2025)

### ✅ COMPLETED: Two-Tier Pattern Matching Architecture

#### Core Architecture Implementation
- **✅ SerialMessageProcessor**: Complete pipeline integration replacing DebuggerMessageParser
- **✅ CircularBuffer**: Pascal study implementation (1MB, no peek operations, save/restore positions)
- **✅ MessageExtractor**: Full Two-Tier pattern matching engine with priority ordering
- **✅ MessageRouter**: Confidence-based routing with Terminal FIRST principle
- **✅ DTRResetManager**: P2 hardware reset synchronization and log boundaries
- **✅ PerformanceMonitor**: Real-time pipeline instrumentation and metrics

#### Pattern Matching Implementation Status
- **✅ Terminal Output Routing**: FULLY FUNCTIONAL - Default route for unrecognized data
- **✅ Buffer Management**: FULLY FUNCTIONAL - 1MB capacity, overflow protection, reset handling
- **⚠️ Text-Based Patterns**: COG messages, P2 system init, backtick commands (requires live P2 testing)
- **⚠️ 80-byte Debugger Packets**: Context boundary validation (requires hardware testing)

#### Integration Status
- **✅ MainWindow Integration**: Complete replacement of old parser with Two-Tier system
- **✅ WindowRouter Integration**: Two-Tier results connected via RouteDestination pattern
- **✅ TypeScript Compilation**: Clean compilation across entire codebase
- **✅ Build System**: Professional Electron-ready package created

#### Production Readiness
- **✅ Ready for Live P2 Hardware Testing**: Core binary protocol handling functional
- **✅ Robust Fallback Behavior**: Unknown patterns safely route to terminal
- **✅ Performance Instrumentation**: Real-time monitoring of pipeline performance
- **✅ Professional Distribution**: Complete macOS app bundle with DMG support

### 🎯 Ready for P2 Community Testing

The Two-Tier Pattern Matching architecture represents a complete reimplementation of the serial data processing core, moving from peek-based parsing to efficient single-pass pattern matching. 

**Key Benefits Achieved**:
1. **Eliminated Architectural Violations**: No more peek operations (Pascal study compliance)
2. **Improved Performance**: Single-pass processing with 1MB buffering for 2Mbps P2 data rates
3. **Enhanced Reliability**: Terminal FIRST routing ensures no data loss
4. **Better Maintainability**: Clean separation between pattern matching and window management
5. **Production Quality**: Comprehensive testing framework and performance monitoring

**Deliverable**: `release/electron-ready-macos.tar.gz` - Complete build ready for P2 hardware validation

The architecture successfully bridges the gap between Chip Gracey's original Pascal implementation and modern TypeScript/Electron development, maintaining the robustness and performance characteristics essential for P2 development while adding cross-platform compatibility and enhanced debugging capabilities.

### Next Phase: Live P2 Hardware Validation

With the Two-Tier Pattern Matching architecture complete, the next phase involves:
1. **P2 Hardware Testing**: Validate text-based pattern matching with real COG output
2. **Multi-COG Debugging**: Test 80-byte debugger packet handling across all 8 P2 cores  
3. **Performance Validation**: Verify 2Mbps sustained data rate handling
4. **Community Feedback**: Integrate improvements based on real-world P2 development usage

This completes the foundational architecture work, establishing PNut-Term-TS as a robust, cross-platform replacement for the Windows-only PST while maintaining full compatibility with existing P2 development workflows.

## Debug Window Routing Architecture

### Window Creation and Naming Convention

The debug window system uses a two-phase approach: window creation and data routing. This architecture supports multiple windows of the same type with unique user-defined names.

#### Window Creation Phase

Debug windows are created using backtick commands with the following format:
```
`<WINDOW_TYPE> <USER_NAME> [parameters...]
```

Examples:
- `` `TERM MyTerminal SIZE 80 24`` - Creates a terminal window named "MyTerminal"
- `` `LOGIC MyLogic SAMPLES 32 'Low' 3 'Mid' 2 'High'`` - Creates a logic analyzer named "MyLogic"
- `` `SCOPE MyScope RANGE 0 100 SIZE 200`` - Creates a scope window named "MyScope"

**Key Points:**
1. The **WINDOW_TYPE** must be one of: TERM, LOGIC, SCOPE, SCOPE_XY, PLOT, BITMAP, MIDI
2. The **USER_NAME** is arbitrary and defined by the user - this becomes the window's unique identifier
3. Multiple windows of the same type are supported with different names (e.g., "MyScope1", "MyScope2")
4. The window is stored internally using the USER_NAME as the key

#### Data Routing Phase

After creation, subsequent data is routed to windows using only the user-defined name:
```
`<USER_NAME> [data...]
```

Examples:
- `` `MyTerminal Hello World`` - Sends "Hello World" to the terminal named "MyTerminal"
- `` `MyLogic 15`` - Sends sample value 15 to the logic analyzer named "MyLogic"
- `` `MyScope 50 60 70`` - Sends data points to the scope named "MyScope"

**Routing Algorithm:**
1. Extract the first word after the backtick (the potential window name)
2. Check if this matches any existing window's user-defined name (case-insensitive)
3. If found, route the entire command to that window's `updateContent()` method
4. If not found, attempt to create a new window (checking if it's a valid window type command)

### Implementation Details

The routing is handled in `mainWindow.ts` in the `handleWindowCommand()` method:

1. **Window Storage**: Windows are stored in `this.displays` map with the user name as the key
2. **Case-Insensitive Matching**: Window names are compared using uppercase conversion for flexibility
3. **Type Inference**: When a command doesn't match an existing window, the system checks if it's a window creation command by examining if the first word is a valid window type

### Multiple Window Support

This architecture specifically supports multiple windows of the same type:

```
`TERM Terminal1 SIZE 40 20
`TERM Terminal2 SIZE 80 24
`TERM Terminal3 SIZE 60 30

`Terminal1 System A Output
`Terminal2 System B Output  
`Terminal3 Debug Messages
```

Each terminal window maintains its own state, buffer, and display properties while sharing the same underlying implementation class.

### Error Handling

- **Duplicate Names**: Attempting to create a window with an existing name will be ignored
- **Invalid Routes**: Data sent to non-existent windows will be logged as unhandled
- **Type Mismatches**: Windows validate incoming data formats and log errors for incompatible data