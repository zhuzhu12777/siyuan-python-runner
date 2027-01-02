<?php
// @args: php8 siyuan
// @stdin: hello php
echo "PHP Args: " . implode(", ", array_slice($argv, 1)) . "\n";
$line = trim(fgets(STDIN) ?: "");
echo "PHP Stdin: " . $line . "\n";
