fn transform(initial: i32, x: i32, y: i32) {
    let mut offset = initial;
    let shifted = move |x: i32| x + offset;
    offset += 1;
    let scaled = |x: i32| x * offset;
    println!("✨ {} {}", shifted(x), scaled(y));
}

fn main() {
    let initial = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(2);
    let x = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(40);
    let y = std::env::args().nth(3).and_then(|s| s.parse::<i32>().ok()).unwrap_or(14);
    transform(initial, x, y);
}
