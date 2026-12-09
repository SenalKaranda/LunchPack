package io.github.senalkaranda.lunchpack;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.TextStyle;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the home-screen widget shows, worked out from the snapshot the app saves (www/js/widget.js).
 * Plain Java, no Android classes, so it runs in ordinary unit tests.
 */
final class LunchWidgetData {

    /** After 3pm today's lunch is over, so the widget looks ahead (same rule as the app's Today screen). */
    static final int SCHOOL_OVER_HOUR = 15;

    // The app is English-only; keep day names English even on a device set to another language.
    private static final Locale LOCALE = Locale.ENGLISH;
    private static final DateTimeFormatter SHORT_DATE = DateTimeFormatter.ofPattern("MMM d", LOCALE);

    /** One day's words and emoji. kind: school | pack | decide | noschool | unknown | setup. */
    static final class Day {

        final String kind;
        final String emoji;
        final String title;
        final String detail;
        final String extra;

        Day(String kind, String emoji, String title, String detail, String extra) {
            this.kind = kind;
            this.emoji = emoji;
            this.title = title;
            this.detail = detail;
            this.extra = extra;
        }
    }

    /** Nothing saved yet: the app has never run, or no school is set. */
    static final Day SETUP = new Day("setup", "🎒" /* backpack */, "LunchPack", "Open the app to get set up", "");

    /** A date the snapshot doesn't cover (the app hasn't been opened for weeks). */
    static final Day NOT_YET = new Day("unknown", "🔮" /* crystal ball */, "No menu yet", "Open LunchPack to check", "");

    private final Map<String, Day> days;

    private LunchWidgetData(Map<String, Day> days) {
        this.days = days;
    }

    /** Parse the app's snapshot JSON. Bad or missing JSON gives an empty snapshot, never an exception. */
    static LunchWidgetData parse(String json) {
        Map<String, Day> days = new HashMap<>();
        if (json != null && !json.isEmpty()) {
            try {
                JSONObject all = new JSONObject(json).optJSONObject("days");
                if (all != null) {
                    for (Iterator<String> it = all.keys(); it.hasNext(); ) {
                        String date = it.next();
                        JSONObject d = all.optJSONObject(date);
                        if (d == null) continue;
                        days.put(
                            date,
                            new Day(d.optString("k", "unknown"), d.optString("e", ""), d.optString("t", ""), d.optString("d", ""), d.optString("x", ""))
                        );
                    }
                }
            } catch (JSONException ignored) {
                days.clear();
            }
        }
        return new LunchWidgetData(Collections.unmodifiableMap(days));
    }

    boolean isEmpty() {
        return days.isEmpty();
    }

    Day dayFor(LocalDate date) {
        if (days.isEmpty()) return SETUP;
        Day d = days.get(date.toString()); // ISO yyyy-MM-dd, same as the app's date keys
        return d != null ? d : NOT_YET;
    }

    /** The school day the widget is about: today, or the next weekday once school is out (and on weekends). */
    static LocalDate targetDate(LocalDateTime now) {
        LocalDate d = now.toLocalDate();
        if (now.getHour() >= SCHOOL_OVER_HOUR) d = d.plusDays(1);
        while (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY) d = d.plusDays(1);
        return d;
    }

    /** "Today", "Tomorrow" or the weekday name, optionally with the date: "Today · Dec 9". */
    static String whenText(LocalDate target, LocalDate today, boolean withDate) {
        String rel;
        if (target.equals(today)) rel = "Today";
        else if (target.equals(today.plusDays(1))) rel = "Tomorrow";
        else rel = target.getDayOfWeek().getDisplayName(TextStyle.FULL, LOCALE);
        return withDate ? rel + " · " + SHORT_DATE.format(target) : rel;
    }

    /** When the widget's answer next changes: 3pm today, or midnight. */
    static LocalDateTime nextChange(LocalDateTime now) {
        LocalDateTime schoolOver = now.toLocalDate().atTime(SCHOOL_OVER_HOUR, 0);
        return now.isBefore(schoolOver) ? schoolOver : now.toLocalDate().plusDays(1).atStartOfDay();
    }
}
