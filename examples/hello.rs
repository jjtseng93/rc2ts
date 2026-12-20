fn main() {
    println!("Hello, {}!", std::env::args().nth(1).as_deref().unwrap_or("world"));
}
