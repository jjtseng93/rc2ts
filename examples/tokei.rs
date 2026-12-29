use std::env;
use std::fs;

fn main() {
    let args: Vec<String> = env::args().collect();
    let contents = fs::read_to_string(&args[1]).unwrap();
    let mut code = 0;
    let mut comments = 0;
    let mut blank = 0;

    for line in contents.lines() {
        if line.trim().is_empty() {
            blank += 1;
        } else if line.trim_start().starts_with("//") {
            comments += 1;
        } else {
            code += 1;
        }
    }
    println!("code: {code}, comments: {comments}, blank: {blank}");
}

// @demo {"description":"統計程式碼、單行註解與空白行數","usage":"<file>"}
// @case {"args":["$file"],"input":"fn main() {\r\n    // 🦀\r\n\r\n}","stdout":"code: 2, comments: 1, blank: 1\n"}
// @case {"args":["$file"],"input":"　\n \t// x\nlet x = 1; // 注","stdout":"code: 1, comments: 1, blank: 1\n"}
