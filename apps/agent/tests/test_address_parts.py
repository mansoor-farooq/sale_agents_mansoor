import pytest

from tools.address_parts import parse_city_province


@pytest.mark.parametrize(
    "address,expected",
    [
        ("1.5 KM Pandoke Road, Off Sue-e-Asil Road, Lahore, Punjab, PK", ("Lahore", "Punjab")),
        ("Plot 5, Korangi Industrial Area, Karachi, Sindh, Pakistan", ("Karachi", "Sindh")),
        ("Office 3, Blue Area, Islamabad, Islamabad Capital Territory", ("Islamabad", "Islamabad Capital Territory")),
        # Unknown stays empty: no province tail, no guessing from a bare city mention.
        ("15 Korangi Industrial Area Karachi", (None, None)),
        ("Main Road, Lahore", (None, None)),
        ("", (None, None)),
        (None, (None, None)),
        # Province known but the preceding segment is not a plausible city -> city stays empty.
        ("Plot 12, Punjab", (None, "Punjab")),
        ("House 12-B, Punjab, PK", (None, "Punjab")),
    ],
)
def test_parse_city_province(address, expected):
    assert parse_city_province(address) == expected
