fn main() {
    let a = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(10);
    let b = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(20);
    println!("{}", a + b);
}

// @demo {"description":"兩數相加","defaults":"10 20"}
// @case {"args":[],"stdout":"30\n"}
// @case {"args":["6","4"],"stdout":"10\n"}
