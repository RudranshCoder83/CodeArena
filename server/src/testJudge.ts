import { judge } from "../utils/judgeCode.js";
import { getProblemBySlug } from "../utils/problem.js";

const code = `#include <bits/stdc++.h>
using namespace std;
int main() {
  int n; cin >> n;
  vector<long long> a(n);
  for (auto &x : a) cin >> x;
  long long t; cin >> t;
  for (int i = 0; i < n; i++)
    for (int j = i + 1; j < n; j++)
      if (a[i] + a[j] == t) { cout << i << " " << j; return 0; }
}`;

judge(getProblemBySlug("two-sum")!, code).then(console.log).catch(console.error);