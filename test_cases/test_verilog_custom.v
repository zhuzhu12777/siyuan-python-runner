// Verilog 自定义语言运行测试（需在插件设置“自定义语言运行命令”中配置 iverilog + vvp）
module tb_counter;
    reg clk = 0;
    reg [3:0] cnt = 0;

    always #5 clk = ~clk;

    initial begin
        $display("=== Verilog Custom Runner Test ===");
        repeat (5) begin
            @(posedge clk);
            cnt <= cnt + 1;
            #1 $display("t=%0t cnt=%0d (0x%0h)", $time, cnt, cnt);
        end
        $display("PASS");
        $finish;
    end
endmodule
