fn main() {
    let initial = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(5);
    let increment = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(4);
    let factor = std::env::args().nth(3).and_then(|s| s.parse::<i32>().ok()).unwrap_or(2);
    let mut n = initial;
    let r = &mut n;
    *r = *r + increment;
    let p = &raw mut n;
    unsafe { *p = *p * factor; }
    println!("{}", n);
}

// @demo {"description":"起始值加上增量後乘以倍率","defaults":"5 4 2"}
// @case {"args":[],"stdout":"18\n"}
// @case {"args":["6","4","2"],"stdout":"20\n"}
