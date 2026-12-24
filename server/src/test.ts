import { runCpp } from "../utils/onlineCompiler.js";

const code = `#include <iostream>
int main() { int a, b; std::cin >> a >> b; std::cout << a + b; }`;

runCpp(code, "2 3").then(console.log).catch(console.error);
