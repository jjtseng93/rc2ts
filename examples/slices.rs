fn twice(n: i32) -> i32 {
    n * 2
}

fn main() {
    let values: [i32; 5] = [3, twice(4), 13, 21, 34];
    let slice = &values[1..4];
    let mut total = 0;
    for &value in slice {
        total += value;
    }
    let text = "樹🌱木";
    let seed = &text[3..7];
    println!("{} {} {}", slice.len(), total, seed);
    println!("{} {} {}", text.len(), text.is_char_boundary(3), text.is_char_boundary(4));
}
