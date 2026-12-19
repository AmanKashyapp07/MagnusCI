import os
import sys
import time
from playwright.sync_api import sync_playwright, expect

BASE_URL = os.environ.get("E2E_BASE_URL", "http://127.0.0.1:5001")
SUITE = os.environ.get("E2E_SUITE", "all")


def login_demo(page):
    page.goto(f"{BASE_URL}/ci/login", wait_until="networkidle")
    btn = page.get_by_role("button", name="Interviewer Demo Access")
    expect(btn).to_be_visible(timeout=5000)
    btn.click()
    page.wait_for_url("**/ci/dashboard**", timeout=10000)
    expect(page.get_by_text("Configured Workspaces")).to_be_visible(timeout=5000)


def run_smoke(browser):
    context = browser.new_context()
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    try:
        login_demo(page)
        expect(page.get_by_text("Demo Light", exact=True)).to_be_visible(timeout=5000)
        expect(page.get_by_text("DB Online")).to_be_visible(timeout=5000)
        expect(page.get_by_text("magnus-ci-demo", exact=True)).to_be_visible(timeout=5000)
        assert not errors, f"Uncaught page errors: {errors}"
        print("[PASS] e2e:smoke")
    finally:
        context.close()


def run_functional(browser):
    context = browser.new_context()
    page = context.new_page()
    repo_name = f"e2e-repo-{int(time.time())}"
    repo_url = f"https://github.com/e2e-test/{repo_name}"
    try:
        login_demo(page)

        # Open collapsed Connect Repository card in DEMO_LIGHT mode
        connect_toggle = page.get_by_role("button", name="+ Connect Additional Repository")
        expect(connect_toggle).to_be_visible(timeout=5000)
        connect_toggle.click()

        page.get_by_label("Project Name").fill(repo_name)
        page.get_by_label("Repository URL").fill(repo_url)
        page.get_by_role("button", name="Connect Hook").click()

        expect(page.get_by_text(repo_name, exact=True)).to_be_visible(timeout=5000)

        # Delete the created workspace and confirm toast so no test data remains
        row = page.locator("div.group", has_text=repo_url).first
        row.get_by_title("Delete Workspace").click()
        confirm_btn = page.get_by_role("button", name="Delete", exact=True)
        expect(confirm_btn).to_be_visible(timeout=5000)
        confirm_btn.click()

        expect(page.get_by_text(repo_name, exact=True)).to_have_count(0, timeout=5000)
        print("[PASS] e2e:functional (with auto-cleanup)")
    finally:
        context.close()


def run_perf(browser):
    context = browser.new_context()
    page = context.new_page()
    try:
        t0 = time.perf_counter()
        page.goto(f"{BASE_URL}/ci/login", wait_until="load")
        load_ms = (time.perf_counter() - t0) * 1000
        assert load_ms < 3000, f"Landing page load too slow: {load_ms:.1f} ms"

        t1 = time.perf_counter()
        resp = page.request.get(f"{BASE_URL}/api/health")
        health_ms = (time.perf_counter() - t1) * 1000
        assert resp.status == 200, f"/api/health returned {resp.status}"
        assert health_ms < 500, f"/api/health too slow: {health_ms:.1f} ms"
        print(f"[PASS] e2e:perf (load={load_ms:.1f}ms, health={health_ms:.1f}ms)")
    finally:
        context.close()


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            if SUITE in ("all", "smoke"):
                run_smoke(browser)
            if SUITE in ("all", "functional"):
                run_functional(browser)
            if SUITE in ("all", "perf"):
                run_perf(browser)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
