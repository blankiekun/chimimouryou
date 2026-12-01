package moe.blankie.chimireader;

import static org.junit.Assert.assertEquals;

import java.net.InetAddress;
import org.junit.Test;

// The same table as the Mihon host's GuardTest: keep them in step.
public class PublicAddressPluginTest {

    @Test
    public void onlyPublicAddressesPass() throws Exception {
        String[] notPublic = {
            "127.0.0.1", "10.0.0.1", "192.168.1.1", "172.16.0.1", "100.64.0.1", "100.100.100.100",
            "169.254.1.1", "0.0.0.0", "224.0.0.1", "240.0.0.1", "::1", "fd00::1", "fe80::1",
            "::ffff:10.0.0.1", "::ffff:100.64.0.1",
        };
        for (String ip : notPublic) assertEquals(ip, false, PublicAddressPlugin.isPublic(InetAddress.getByName(ip)));
        for (String ip : new String[] { "1.1.1.1", "100.128.0.1", "2606:4700::1111", "::ffff:1.1.1.1" }) {
            assertEquals(ip, true, PublicAddressPlugin.isPublic(InetAddress.getByName(ip)));
        }
    }
}
