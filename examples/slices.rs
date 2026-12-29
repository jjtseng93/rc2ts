fn twice(n: i32) -> i32 {
    n * 2
}

fn inspect_slice(a: i32, b: i32, c: i32) {
    let values: [i32; 5] = [3, twice(a), b, c, 34];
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

fn main() {
    let a = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(4);
    let b = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(13);
    let c = std::env::args().nth(3).and_then(|s| s.parse::<i32>().ok()).unwrap_or(21);
    inspect_slice(a, b, c);
}

// @demo {"description":"第一個值加倍後求切片總和","defaults":"4 13 21"}
// @case {"args":[],"stdout":"3 42 🌱\n10 true false\n"}
// @case {"args":["6","4","2"],"stdout":"3 18 🌱\n10 true false\n"}
