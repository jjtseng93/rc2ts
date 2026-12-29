use std::env;
use std::fs;

fn main() {
    let args: Vec<String> = env::args().collect();
    let pattern = &args[1];
    let text = fs::read_to_string(&args[2]).unwrap();

    for (index, line) in text.lines().enumerate() {
        if line.contains(pattern.as_str()) {
            println!("{}:{}", index + 1, line);
        }
    }
}

// @demo {"description":"列出含指定文字的行與行號","usage":"<pattern> <file>"}
// @case {"args":["🦀","$file"],"input":"甲🦀\r\nbeta\r\n🦀","stdout":"1:甲🦀\n3:🦀\n"}
// @case {"args":["z","$file"],"input":"alpha\nbeta\n","stdout":""}
