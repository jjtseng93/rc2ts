fn main() {
    let a = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(10);
    let b = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(20);
    println!("{}", a + b);
}
