package io.github.senalkaranda.lunchpack;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.time.LocalDate;
import java.time.LocalDateTime;
import org.junit.Test;

public class LunchWidgetDataTest {

    // Wed Dec 9 2026 .. Mon Dec 14 2026
    private static final LocalDate WED = LocalDate.of(2026, 12, 9);
    private static final LocalDate THU = WED.plusDays(1);
    private static final LocalDate FRI = WED.plusDays(2);
    private static final LocalDate SAT = WED.plusDays(3);
    private static final LocalDate SUN = WED.plusDays(4);
    private static final LocalDate MON = WED.plusDays(5);

    private static final String SNAPSHOT =
        "{\"v\":1,\"days\":{" +
        "\"2026-12-09\":{\"k\":\"school\",\"e\":\"🌮\",\"t\":\"School lunch\",\"d\":\"Beef Soft Taco\",\"x\":\"\"}," +
        "\"2026-12-10\":{\"k\":\"pack\",\"e\":\"🎒\",\"t\":\"Pack lunch\",\"d\":\"Pick your lunchbox!\",\"x\":\"\"}," +
        "\"2026-12-14\":{\"k\":\"decide\",\"e\":\"🍗\",\"t\":\"Time to choose!\",\"d\":\"Chicken Tenders\",\"x\":\"🌟 New food!\"}" +
        "}}";

    @Test
    public void beforeThreePmTheWidgetShowsToday() {
        assertEquals(WED, LunchWidgetData.targetDate(WED.atTime(0, 0)));
        assertEquals(WED, LunchWidgetData.targetDate(WED.atTime(7, 30)));
        assertEquals(WED, LunchWidgetData.targetDate(WED.atTime(14, 59)));
    }

    @Test
    public void afterThreePmItLooksAheadToTomorrow() {
        assertEquals(THU, LunchWidgetData.targetDate(WED.atTime(15, 0)));
        assertEquals(THU, LunchWidgetData.targetDate(WED.atTime(23, 59)));
    }

    @Test
    public void fridayAfternoonAndWeekendsShowMonday() {
        assertEquals(FRI, LunchWidgetData.targetDate(FRI.atTime(9, 0)));
        assertEquals(MON, LunchWidgetData.targetDate(FRI.atTime(15, 30)));
        assertEquals(MON, LunchWidgetData.targetDate(SAT.atTime(10, 0)));
        assertEquals(MON, LunchWidgetData.targetDate(SUN.atTime(20, 0)));
    }

    @Test
    public void whenTextSaysTodayTomorrowOrTheDayName() {
        assertEquals("Today", LunchWidgetData.whenText(WED, WED, false));
        assertEquals("Today · Dec 9", LunchWidgetData.whenText(WED, WED, true));
        assertEquals("Tomorrow · Dec 10", LunchWidgetData.whenText(THU, WED, true));
        assertEquals("Monday", LunchWidgetData.whenText(MON, SAT, false));
        assertEquals("Monday · Dec 14", LunchWidgetData.whenText(MON, FRI, true));
    }

    @Test
    public void nextChangeIsThreePmThenMidnight() {
        assertEquals(WED.atTime(15, 0), LunchWidgetData.nextChange(WED.atTime(7, 30)));
        assertEquals(THU.atStartOfDay(), LunchWidgetData.nextChange(WED.atTime(15, 0)));
        assertEquals(THU.atStartOfDay(), LunchWidgetData.nextChange(WED.atTime(22, 10)));
    }

    @Test
    public void readsTheAppSnapshot() {
        LunchWidgetData data = LunchWidgetData.parse(SNAPSHOT);
        LunchWidgetData.Day wed = data.dayFor(WED);
        assertEquals("school", wed.kind);
        assertEquals("🌮", wed.emoji);
        assertEquals("School lunch", wed.title);
        assertEquals("Beef Soft Taco", wed.detail);
        assertEquals("", wed.extra);
        assertEquals("pack", data.dayFor(THU).kind);
        assertEquals("🌟 New food!", data.dayFor(MON).extra);
    }

    @Test
    public void aDateTheSnapshotDoesNotCoverSaysMenuNotOutYet() {
        LunchWidgetData data = LunchWidgetData.parse(SNAPSHOT);
        assertSame(LunchWidgetData.NOT_YET, data.dayFor(FRI));
        assertSame(LunchWidgetData.NOT_YET, data.dayFor(LocalDate.of(2027, 3, 1)));
    }

    @Test
    public void noOrBrokenSnapshotAsksToOpenTheApp() {
        for (String json : new String[] { null, "", "{\"v\":1,\"days\":{}}", "not json", "{\"days\":[1,2]}" }) {
            LunchWidgetData data = LunchWidgetData.parse(json);
            assertTrue(data.isEmpty());
            assertSame(LunchWidgetData.SETUP, data.dayFor(WED));
        }
    }

    @Test
    public void missingFieldsDoNotCrash() {
        LunchWidgetData data = LunchWidgetData.parse("{\"days\":{\"2026-12-09\":{}}}");
        LunchWidgetData.Day d = data.dayFor(WED);
        assertEquals("unknown", d.kind);
        assertEquals("", d.title);
    }

    @Test
    public void endToEndAtThreeThirtyOnWednesdayShowsThursdaysPackDay() {
        LocalDateTime now = WED.atTime(15, 30);
        LunchWidgetData.Day d = LunchWidgetData.parse(SNAPSHOT).dayFor(LunchWidgetData.targetDate(now));
        assertEquals("pack", d.kind);
        assertEquals("Tomorrow · Dec 10", LunchWidgetData.whenText(LunchWidgetData.targetDate(now), now.toLocalDate(), true));
    }
}
