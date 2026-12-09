<?php
// OAuth discovery documents (public, flag-independent, read-only).
//   GET oauth_meta.php?doc=resource  → protected-resource metadata for mcp.php (RFC 9728) — mcp.php's 401 links here
//   GET oauth_meta.php[?doc=as]      → authorization-server metadata (RFC 8414)
// Also reached through rewrites: labanos.dk/.well-known/oauth-authorization-server/cellar and
// …/openid-configuration/cellar (php/wellknown/, uploaded by deploy-php.yml), and /cellar/.well-known/* (php/.htaccess).
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/oauth_lib.php';

header('Cache-Control: public, max-age=300');
out(($_GET['doc'] ?? 'as') === 'resource' ? resource_metadata() : oauth_metadata());
