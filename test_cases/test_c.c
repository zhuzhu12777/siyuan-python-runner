// @args: 9 16 25
// @stdin: 42
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

int main(int argc, char *argv[]) {
    printf("C Compiler Test (argc=%d)\n", argc);
    for (int i = 1; i < argc; i++) {
        double v = atof(argv[i]);
        printf("  sqrt(%.1f) = %.2f\n", v, sqrt(v));
    }
    int x = 0;
    if (scanf("%d", &x) == 1) {
        printf("Stdin integer = %d, squared = %d\n", x, x * x);
    }
    return 0;
}
