/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

package moe.chimimouryou.mihon

import org.junit.Assert.assertEquals
import org.junit.Test
import java.net.InetAddress

// The same table as the Android copy's PublicAddressPluginTest: keep them in step.
class GuardTest {
    @Test
    fun onlyPublicAddressesPass() {
        val private = listOf(
            "127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "100.64.0.1", "100.100.100.100",
            "169.254.1.1", "0.0.0.0", "224.0.0.1", "240.0.0.1", "::1", "fd00::1", "fe80::1",
            "::ffff:10.0.0.1", "::ffff:100.64.0.1",
        )
        for (ip in private) assertEquals(ip, false, Guard.isPublic(InetAddress.getByName(ip)))
        for (ip in listOf("1.1.1.1", "100.128.0.1", "2606:4700::1111", "::ffff:1.1.1.1")) {
            assertEquals(ip, true, Guard.isPublic(InetAddress.getByName(ip)))
        }
    }
}
