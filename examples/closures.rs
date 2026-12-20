fn main() {
    let mut offset = 2;
    let shifted = move |x: i32| x + offset;
    offset += 1;
    let scaled = |x: i32| x * offset;
    println!("✨ {} {}", shifted(40), scaled(14));
}
