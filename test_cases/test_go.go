// @args: go-runner 1.3.0
// @stdin: Alice
// @stdin: Bob
package main

import (
	"bufio"
	"fmt"
	"os"
	"strings"
)

func main() {
	fmt.Printf("Go Args: %v\n", os.Args[1:])
	scanner := bufio.NewScanner(os.Stdin)
	var names []string
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line != "" {
			names = append(names, line)
		}
	}
	fmt.Printf("Go Stdin Names (%d): %s\n", len(names), strings.Join(names, ", "))
}
