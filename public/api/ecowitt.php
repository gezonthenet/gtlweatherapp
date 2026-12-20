<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Robots-Tag: noindex, nofollow, noarchive');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('Referrer-Policy: no-referrer');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

// Load credentials and share keys from outside public_html
$configCandidates = [];
if (!empty($_SERVER['DOCUMENT_ROOT'])) {
    $configCandidates[] = dirname(rtrim($_SERVER['DOCUMENT_ROOT'], '/\\')) . '/weather_config.php';
}
$configCandidates[] = '/home/timeless/weather_config.php';

$config = null;
foreach ($configCandidates as $candidate) {
    if (is_readable($candidate)) {
        $loaded = require $candidate;
        if (is_array($loaded)) {
            $config = $loaded;
            break;
        }
    }
}

if ($config === null || empty($config['ecowitt_app_key']) || empty($config['ecowitt_api_key']) || empty($config['share_keys']) || !is_array($config['share_keys'])) {
    http_response_code(500);
    echo json_encode(['error' => 'Server configuration error']);
    exit;
}

// Accept share key from header first, then query param
$providedKey = '';
if (!empty($_SERVER['HTTP_X_WEATHER_KEY'])) {
    $providedKey = trim((string)$_SERVER['HTTP_X_WEATHER_KEY']);
} elseif (isset($_GET['key']) && is_string($_GET['key'])) {
    $providedKey = trim($_GET['key']);
}

$authorized = false;
if ($providedKey !== '') {
    foreach ($config['share_keys'] as $validKey) {
        if (is_string($validKey) && $validKey !== '' && hash_equals($validKey, $providedKey)) {
            $authorized = true;
            break;
        }
    }
}

if (!$authorized) {
    http_response_code(401);
    echo json_encode(['error' => 'Unauthorized']);
    exit;
}

// Strict endpoint & parameter allowlist
$allowedEndpoints = [
    'list' => [],
    'info' => ['mac'],
    'history' => ['mac', 'start_date', 'end_date', 'cycle_type', 'call_back', 'temp_unitid', 'rainfall_unitid'],
    'real_time' => ['mac', 'call_back', 'temp_unitid', 'rainfall_unitid'],
];

$endpoint = isset($_GET['endpoint']) && is_string($_GET['endpoint']) ? trim($_GET['endpoint']) : '';
if (!array_key_exists($endpoint, $allowedEndpoints)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid endpoint']);
    exit;
}

$query = [
    'application_key' => (string)$config['ecowitt_app_key'],
    'api_key' => (string)$config['ecowitt_api_key'],
];

foreach ($allowedEndpoints[$endpoint] as $paramName) {
    if (isset($_GET[$paramName]) && is_string($_GET[$paramName]) && $_GET[$paramName] !== '') {
        $query[$paramName] = $_GET[$paramName];
    }
}

$upstreamUrl = 'https://api.ecowitt.net/api/v3/device/' . $endpoint . '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);

$ch = curl_init($upstreamUrl);
if ($ch === false) {
    http_response_code(502);
    echo json_encode(['error' => 'Failed to initialize upstream request']);
    exit;
}

curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_ENCODING => '',
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_TIMEOUT => 20,
    CURLOPT_HTTPHEADER => ['Accept: application/json'],
]);

$responseBody = curl_exec($ch);
$curlErrNo = curl_errno($ch);
$httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

if ($curlErrNo !== 0 || $responseBody === false) {
    http_response_code(502);
    echo json_encode(['error' => 'Upstream weather service unavailable']);
    exit;
}

http_response_code($httpCode >= 200 && $httpCode < 600 ? $httpCode : 502);
echo $responseBody;
