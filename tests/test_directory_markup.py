"""一覧の件数・版・日付・名前が、手で直し忘れてもずれないことを確かめる。"""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / 'webui-apps.html').read_text(encoding='utf-8')


class DirectoryMarkupTest(unittest.TestCase):
    def test_group_counts_match_rows_without_javascript(self):
        groups = re.findall(r'<details class="app-group.*?</details>\s*(?=<details class="app-group|<footer>)', HTML, re.S)
        self.assertEqual(len(groups), 6)
        for group in groups:
            count = int(re.search(r'class="group-count">(\d+)件', group).group(1))
            self.assertEqual(count, group.count('<tr class="app-card"'))
        self.assertIn('data-group="stopped" data-fixed', groups[-1])

    def test_version_and_last_updated_match_latest_history(self):
        latest = json.loads((ROOT / 'webui-release-history.json').read_text(encoding='utf-8'))['versions'][0]
        self.assertIn('>v' + latest['version'] + '</a>', HTML)
        self.assertIn('<p>最終更新: ' + latest['timestamp'][:10] + '</p>', HTML)
        self.assertTrue(latest['version'].startswith(latest['timestamp'][:10].replace('-', '.')))

    def test_no_fixed_observation_date_is_shown(self):
        self.assertNotRegex(HTML, r'\d+/\d+確認|年\d+月\d+日確認|\d{4}-\d{2}-\d{2}確認')

    def test_service_names_and_links_are_distinct(self):
        services = re.findall(r'class="service-link" href="([^"]+)"[^>]*>([^<]+)</a>', HTML)
        self.assertEqual(len(services), 30)
        self.assertEqual(len({url for url, _ in services}), 30)
        self.assertEqual(len({name for _, name in services}), 30)
        self.assertNotRegex(HTML, r'(?i)qwen')
        self.assertEqual(dict(services)['https://192.168.68.221:8023/playground'], 'TTSプレイグラウンド')


if __name__ == '__main__':
    unittest.main()
