package org.parsedock.governance;

import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.integration.AgentClient;
import org.springframework.stereotype.Service;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;

@Service
public class HealthService {

    private final DataSource dataSource;
    private final ObjectStorage objectStorage;
    private final AgentClient agentClient;

    public HealthService(
        DataSource dataSource,
        ObjectStorage objectStorage,
        AgentClient agentClient
    ) {
        this.dataSource = dataSource;
        this.objectStorage = objectStorage;
        this.agentClient = agentClient;
    }

    public boolean isReady() {
        return databaseReady()
            && objectStorage.isReady()
            && agentClient.isReachable();
    }

    private boolean databaseReady() {
        try (
            Connection connection = dataSource.getConnection();
            PreparedStatement statement =
                connection.prepareStatement("SELECT 1");
            ResultSet resultSet = statement.executeQuery()
        ) {
            return resultSet.next() && resultSet.getInt(1) == 1;
        } catch (SQLException ex) {
            return false;
        }
    }
}
