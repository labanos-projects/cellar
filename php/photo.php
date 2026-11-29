<?php
// Upload your own label photo (no AI involved).
//   POST photo.php {image: <base64 jpeg/png/webp>} → {url}
// The app then sets it on the vintage (label_image_url, label_image_credit = null).
require_once __DIR__ . '/lib.php';
require_once __DIR__ . '/label_lib.php';
require_user($pdo);
if (method() !== 'POST') fail(405, 'Method not allowed');
$b64 = preg_replace('/^data:[^,]*,/', '', (string)(body()['image'] ?? ''));
[$url] = store_label_photo(base64_decode($b64, true));
if (!$url) fail(500, 'Couldn’t save the photo on the server.');
out(['url' => $url], 201);
