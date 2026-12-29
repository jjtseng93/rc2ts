use std::{env, fs};

fn main() {
    let args: Vec<String> = env::args().collect();
    let text = fs::read_to_string(&args[1]).unwrap();
    let mut lines = 0;
    let mut words = 0;
    let mut longest = 0;
    for line in text.lines() {
        lines += 1;
        words += line.split_whitespace().count();
        if line.len() > longest {
            longest = line.len();
        }
    }
    println!("{} {} {} {}", lines, words, text.len(), longest);
}

// @demo {"description":"統計行數、單字數、檔案位元組數與最長行的位元組數","usage":"<file>"}
// @case {"args":["$file"],"input":"abc 🦀\r\n\r\nhello 世","stdout":"3 4 21 9\n"}
// @case {"args":["$file"],"input":"\talpha　β\n","stdout":"1 2 12 11\n"}
