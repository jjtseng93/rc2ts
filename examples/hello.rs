fn main() {
    println!("Hello, {}!", std::env::args().nth(1).as_deref().unwrap_or("world"));
}

// @demo {"description":"問候指定名字，支援中文與 emoji","defaults":"world"}
// @case {"args":[],"stdout":"Hello, world!\n"}
// @case {"args":["小明🦀"],"stdout":"Hello, 小明🦀!\n"}
