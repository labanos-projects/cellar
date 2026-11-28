<?php
// Label-scanning config. TEMPLATE: the deploy workflow fills the key from the
// org-level GEMINI_API_KEY secret. If that secret is missing the key stays
// empty and scan.php answers "not set up" — everything else keeps working.
define('GEMINI_API_KEY', '%%GEMINI_API_KEY%%');
define('GEMINI_MODEL', 'gemini-3.8-flash');
define('GEMINI_API_BASE', 'https://generativelanguage.googleapis.com/v1beta');
