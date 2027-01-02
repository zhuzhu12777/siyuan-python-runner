#!/usr/bin/env bash
# @args: hello "SiYuan Shell"
# @stdin: line_from_stdin_1
# @stdin: line_from_stdin_2

echo "Shell Args ($#): $*"
echo "Arg1=$1 | Arg2=$2"
read -r first_line
read -r second_line
echo "Stdin1=${first_line}"
echo "Stdin2=${second_line}"
uname -s
