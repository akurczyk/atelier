// Loads every Companion intent module; each registers its intents with the core (../brain.js)
// through `area(priority)`, so the order here doesn't matter — priorities decide.
import './conversation.js';   // 10
import './routines.js';       // 15  "every Monday tidy Downloads"
import './system.js';         // 20 time, date, maths · 40 appearance
import './timers.js';         // 30
import './props.js';          // 45  find / tag / rate by properties, selection questions, tasks, weather
import './windows.js';        // 50
import './calendar.js';       // 60
import './mail.js';           // 70
import './messages.js';       // 80
import './music.js';          // 90
import './web.js';            // 100
import './writing.js';        // 110
import './files.js';          // 120
import './open.js';           // 190 settings panes · 200 open
