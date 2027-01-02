// @args: rustc siyuan
// @stdin: hello rust
use std::env;
use std::io::{self, BufRead};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    println!("Rust Args: {:?}", args);
    let stdin = io::stdin();
    for (idx, line) in stdin.lock().lines().enumerate() {
        if let Ok(text) = line {
            println!("Line {}: {}", idx + 1, text.to_uppercase());
        }
    }
}
