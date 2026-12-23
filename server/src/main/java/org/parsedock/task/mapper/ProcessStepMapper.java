package org.parsedock.task.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.parsedock.task.entity.ProcessStepEntity;

@Mapper
public interface ProcessStepMapper extends BaseMapper<ProcessStepEntity> {
}
