package moe.blankie.chimireader;

import static org.junit.Assert.assertEquals;

import java.net.Inet6Address;
import java.net.InetAddress;
import org.junit.Test;

// The same table as the Mihon host's GuardTest: keep them in step.
public class PublicAddressPluginTest {

    @Test
    public void onlyPublicAddressesPass() throws Exception {
        String[] notPublic = {
            "127.0.0.1", "10.0.0.1", "192.168.0.1", "172.16.0.1", "100.64.0.1", "100.100.100.100",
            "169.254.1.1", "0.0.0.0", "224.0.0.1", "240.0.0.1", "::1", "fd00::1", "fe80::1",
            "::ffff:10.0.0.1", "::ffff:100.64.0.1",
        };
        for (String ip : notPublic) assertEquals(ip, false, PublicAddressPlugin.isPublic(address(ip)));
        for (String ip : new String[] { "1.1.1.1", "100.128.0.1", "2606:4700::1111", "::ffff:1.1.1.1" }) {
            assertEquals(ip, true, PublicAddressPlugin.isPublic(address(ip)));
        }
    }

    // getByName turns "::ffff:a.b.c.d" into an Inet4Address: build a real v4-mapped Inet6Address.
    private static InetAddress address(String ip) throws Exception {
        if (!ip.startsWith("::ffff:")) return InetAddress.getByName(ip);
        byte[] bytes = new byte[16];
        bytes[10] = bytes[11] = (byte) 0xff;
        System.arraycopy(InetAddress.getByName(ip.substring(7)).getAddress(), 0, bytes, 12, 4);
        return Inet6Address.getByAddress(null, bytes, -1);
    }
}
