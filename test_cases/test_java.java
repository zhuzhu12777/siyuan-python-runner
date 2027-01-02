// @args: Java11+ SiYuan
// @stdin: 100 200
import java.util.Arrays;
import java.util.Scanner;

public class HelloSiYuan {
    public static void main(String[] args) {
        System.out.println("Java Class: HelloSiYuan");
        System.out.println("Args: " + Arrays.toString(args));
        try (Scanner sc = new Scanner(System.in)) {
            if (sc.hasNextInt()) {
                int a = sc.nextInt();
                int b = sc.hasNextInt() ? sc.nextInt() : 0;
                System.out.printf("Stdin sum: %d + %d = %d%n", a, b, a + b);
            }
        }
    }
}
