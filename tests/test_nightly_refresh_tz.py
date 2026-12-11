"""Pruebas del refresh nocturno: fechas naive/aware, 'Z', nulas/malformadas e idempotencia."""
import copy
import importlib.util
import json
import unittest
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location('nightly_tz', Path(__file__).parents[1] / 'cli/nightly_refresh.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
UTC = UTC


def row(i, last_seen, first_seen='2026-12-01'):
    return dict(id=str(i), url=f'https://broker.example/listing/{i}/', title=f'Business {i}', asking_price=100000,
                cash_flow=30000, revenue=200000, state='TX', first_seen=first_seen, last_seen=last_seen, vertical='hvac')


class ParseUtcTests(unittest.TestCase):
    def test_naive_datetime_assumed_utc(self):
        self.assertEqual(m.parse_utc('2026-12-10T05:00:00'), datetime(2026, 12, 10, 5, tzinfo=UTC))

    def test_aware_offset_converted(self):
        self.assertEqual(m.parse_utc('2026-12-10T00:00:00-05:00'), datetime(2026, 12, 10, 5, tzinfo=UTC))

    def test_iso_z(self):
        self.assertEqual(m.parse_utc('2026-12-10T05:00:00Z'), datetime(2026, 12, 10, 5, tzinfo=UTC))
        self.assertEqual(m.parse_utc('2026-12-10T05:00:00.123456z').microsecond, 123456)

    def test_date_only_and_space_separator(self):
        self.assertEqual(m.parse_utc('2026-12-10'), datetime(2026, 12, 10, tzinfo=UTC))
        self.assertEqual(m.parse_utc('2026-12-10 05:00:00'), datetime(2026, 12, 10, 5, tzinfo=UTC))

    def test_datetime_objects(self):
        self.assertEqual(m.parse_utc(datetime(2026, 12, 10, 5)).tzinfo, UTC)
        self.assertEqual(m.parse_utc(datetime(2026, 12, 10, 5, tzinfo=timezone(timedelta(hours=-5)))).hour, 10)

    def test_null_and_malformed(self):
        for bad in (None, '', '   ', 'nan', 'ayer', '2026-13-45', True, 12, {}, []):
            self.assertIsNone(m.parse_utc(bad), bad)


class StaleAndMixedFeedTests(unittest.TestCase):
    NOW = datetime(2026, 12, 11, 5, 0, 5, tzinfo=UTC)

    def test_mixed_feed_does_not_raise(self):
        rows = [row(1, '2026-12-10T22:00:00'), row(2, '2026-12-10T23:00:00Z'), row(3, '2026-12-09'),
                row(4, None), row(5, 'basura'), row(6, '2026-12-10T19:30:00-05:00'), 'no-dict']
        latest = m.latest_observed(rows)
        self.assertEqual(latest, datetime(2026, 12, 11, 0, 30, tzinfo=UTC))
        self.assertFalse(m.source_is_stale(latest, self.NOW))

    def test_regression_naive_minus_aware(self):
        # Antes: now (aware) - fromisoformat('...naive') => TypeError en 25 de 31 corridas.
        latest = m.latest_observed([row(1, '2026-11-17T04:00:00')])
        self.assertEqual(latest.tzinfo, UTC)
        self.assertTrue(m.source_is_stale(latest, self.NOW))

    def test_stale_when_no_valid_dates(self):
        self.assertIsNone(m.latest_observed([row(1, None), row(2, 'x')]))
        self.assertTrue(m.source_is_stale(None, self.NOW))

    def test_bogota_day_naive_and_aware_agree(self):
        self.assertEqual(m.bogota_day('2026-12-11T05:00:00'), m.bogota_day('2026-12-11T00:00:00-05:00'))
        self.assertIsNone(m.bogota_day('malformada'))

    def test_sort_with_mixed_first_seen(self):
        rows = [row(1, '2026-12-10', first_seen='2026-12-01T10:00:00'), row(2, '2026-12-10', first_seen='2026-12-05T10:00:00Z'),
                row(3, '2026-12-10', first_seen=None), row(4, '2026-12-10', first_seen='2026-12-03')]
        batch, _ = m.build_batch(rows, {'deals': []})
        self.assertEqual([b['external_id'] for b in batch], ['2', '4', '1', '3'])


class IdempotenceTests(unittest.TestCase):
    def test_build_batch_idempotent_and_pure(self):
        rows = [row(i, '2026-12-10T05:00:00' if i % 2 else '2026-12-10T05:00:00Z') for i in range(1, 30)]
        current = {'deals': [{'id': 'v', 'source': 'rejigg', 'source_url': 'https://broker.example/listing/3',
                              'mandates': ['sherry_5_25m'], 'flow_type': 'EBITDA', 'tier': 'A',
                              'verification': {'status': 'verified', 'verified_on': '2026-12-11'}}]}
        before = copy.deepcopy(current)
        a = m.build_batch(copy.deepcopy(rows), current)
        b = m.build_batch(copy.deepcopy(rows), current)
        self.assertEqual(json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True))
        self.assertEqual(current, before)  # no toca mandato/verificación/tier/flujo de la base
        self.assertNotIn('https://broker.example/listing/3', [r['source_url'] for r in a[0]])  # ficha verificada no se reimporta

    def test_normalize_keeps_raw_date_format(self):
        x = m.normalize(row(1, '2026-12-10T05:00:00'))
        self.assertEqual(x['last_seen_at'], '2026-12-10T05:00:00')  # compatibilidad con deals.json


if __name__ == '__main__':
    unittest.main()
