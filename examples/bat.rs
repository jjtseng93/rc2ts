use std::env;
use std::fs;

fn main() {
    let args: Vec<String> = env::args().collect();
    let contents = fs::read_to_string(&args[1]).expect("Could not read file");

    for (number, line) in contents.lines().enumerate() {
        println!("{} | {}", number + 1, line);
    }
}

// @demo {"description":"為每行文字加上行號","usage":"<file>"}
// @case {"args":["$file"],"input":"甲\r\n\r\n🦀\n","stdout":"1 | 甲\n2 | \n3 | 🦀\n"}
// @case {"args":["$file"],"input":"one\nlast","stdout":"1 | one\n2 | last\n"}
