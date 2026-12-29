fn fib(n: u32) -> u32 {
    if n == 0 {
        return 0;
    }
    let mut previous = 0;
    let mut current = 1;
    let mut i = 1;
    while i < n {
        let next = previous + current;
        previous = current;
        current = next;
        i += 1;
    }
    current
}

fn gcd(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        let remainder = a % b;
        a = b;
        b = remainder;
    }
    a
}

fn main() {
    let n = std::env::args().nth(1).and_then(|s| s.parse::<u32>().ok()).unwrap_or(20);
    let a = std::env::args().nth(2).and_then(|s| s.parse::<u32>().ok()).unwrap_or(1071);
    let b = std::env::args().nth(3).and_then(|s| s.parse::<u32>().ok()).unwrap_or(462);
    if n <= 47 {
        println!("fib({}) = {}", n, fib(n));
    } else {
        println!("fib index must be 0..=47");
    }
    println!("gcd({}, {}) = {}", a, b, gcd(a, b));
}

// @demo {"description":"Fibonacci 索引及求 GCD 的兩數","defaults":"20 1071 462"}
// @case {"args":[],"stdout":"fib(20) = 6765\ngcd(1071, 462) = 21\n"}
// @case {"args":["6","4","2"],"stdout":"fib(6) = 8\ngcd(4, 2) = 2\n"}
