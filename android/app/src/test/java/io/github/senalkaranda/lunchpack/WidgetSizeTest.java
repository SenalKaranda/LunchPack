package io.github.senalkaranda.lunchpack;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** Size steps for Android 11 and older (Android 12+ picks between the same steps itself). */
public class WidgetSizeTest {

    @Test
    public void picksTheLargestSizeThatFits() {
        assertEquals(TodayLunchWidget.Size.SMALL, TodayLunchWidget.Size.fitting(140, 140)); // phone 2x2
        assertEquals(TodayLunchWidget.Size.WIDE, TodayLunchWidget.Size.fitting(220, 100)); // short and wide
        assertEquals(TodayLunchWidget.Size.ROOMY, TodayLunchWidget.Size.fitting(250, 120)); // phone 3x2
        assertEquals(TodayLunchWidget.Size.ROOMY, TodayLunchWidget.Size.fitting(260, 260)); // tablet 2x2
        assertEquals(TodayLunchWidget.Size.LARGE, TodayLunchWidget.Size.fitting(360, 190)); // tablet 3x2
    }

    @Test
    public void tooSmallFallsBackToSmallAndUnknownToRoomy() {
        assertEquals(TodayLunchWidget.Size.SMALL, TodayLunchWidget.Size.fitting(90, 60));
        assertEquals(TodayLunchWidget.Size.ROOMY, TodayLunchWidget.Size.fitting(0, 0));
        assertEquals(TodayLunchWidget.Size.WIDE, TodayLunchWidget.Size.fitting(250, 0)); // height unknown: assumes 110dp
    }
}
